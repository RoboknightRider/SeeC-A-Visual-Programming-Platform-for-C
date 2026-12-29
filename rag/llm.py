"""
llm.py — the AI models behind the tutor: Gemini online, a small GGUF model on this computer.

Hybrid mode: when GEMINI_API_KEY is set (environment or the repo's .env, as server.ts reads it)
and the internet is reachable, hints and chat go to Gemini first ("Online mode" in the UI: fast). If that
fails, times out or there's no connection, the same request falls back to the local model
("Local Offline Mode") without the learner noticing. SEEC_CLOUD_AI=off keeps everything local.

Local model: a quantised GGUF, through one of two backends (SEEC_LLM_BACKEND):
  auto       (default) use llama-server if server.ts already runs it on :8080, otherwise
             load the model in this process with llama-cpp-python. Never both: two copies of
             the model would double the RAM it needs.
  server     always use the OpenAI-compatible endpoint at SEEC_LLM_URL.
  inprocess  always load SEEC_MODEL_PATH with llama-cpp-python.
  off        no model; hints use their written text and chat returns 503.

The in-process model loads on first use with settings sized for a laptop (2048-token context,
CPU threads = physical cores, memory-mapped weights, no GPU unless SEEC_GPU_LAYERS is set),
and loads even when free RAM is low (it logs a warning; answers are just slower). Requests
are answered one at a time, and the local model gets as long as it needs to finish.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import socket
import threading
import time
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from rag_pipeline import env_value

log = logging.getLogger("llm")

REPO_ROOT = Path(__file__).resolve().parent.parent

LLM_BACKEND = os.environ.get("SEEC_LLM_BACKEND", "auto").lower()
LLM_URL = os.environ.get("SEEC_LLM_URL", "http://127.0.0.1:8080/v1/chat/completions")
MODEL_PATH = Path(os.environ.get("SEEC_MODEL_PATH", REPO_ROOT / "models" / "seec-tutor.gguf"))
N_CTX = int(os.environ.get("SEEC_CTX", "2048"))
GPU_LAYERS = int(os.environ.get("SEEC_GPU_LAYERS", "0"))
# Only a dead llama-server is given up on: no data at all for this long (not a limit on the answer).
LOCAL_STALL_TIMEOUT_S = 600
LOCAL_LOAD_TIMEOUT_S = 180     # and llama-server may take this long to load the model

CLOUD_MODE = os.environ.get("SEEC_CLOUD_AI", "auto").lower()   # auto | off
CLOUD_MODEL = env_value("SEEC_CLOUD_MODEL") or "gemini-3.5-flash-lite"  # same model as server/aiProviders.ts
# As little "thinking" as the model allows: it would eat the answer budget and add seconds.
# Gemini 2.5 takes a token budget; newer models reject that and take a level.
CLOUD_THINKING = {"thinkingBudget": 0} if "gemini-2.5" in CLOUD_MODEL else {"thinkingLevel": "minimal"}
CLOUD_HOST = "generativelanguage.googleapis.com"


# The C code in a local answer is likely wrong when the average log-probability of its tokens (0 = certain,
# more negative = guessing) is at or below this. From the Qwen2.5-Coder 1.5B benchmark (seed 42; seeds 67
# and 69 gave -0.022): a weak cut-off that flags most code. Measure it again for another model.
# server/config.ts has the same default; see "How sure the local model is" in README.md.
DEFAULT_MIN_LOGPROB = -0.030

Token = tuple[str, float]  # a piece of the answer and its log-probability


def _min_logprob() -> float | None:
    value = (env_value("SEEC_LOCAL_MIN_LOGPROB") or "").strip().lower()
    if value == "off":
        return None
    try:
        limit = float(value or DEFAULT_MIN_LOGPROB)
    except ValueError:
        limit = math.nan
    if math.isfinite(limit) and limit < 0:
        return limit
    log.warning("SEEC_LOCAL_MIN_LOGPROB must be a number below 0, or off (it is %r); using %s", value, DEFAULT_MIN_LOGPROB)
    return DEFAULT_MIN_LOGPROB


MIN_LOGPROB = _min_logprob()  # until the learner picks one in Settings
TEMPERATURE = 0.3


def code_logprob(tokens: list[Token]) -> float | None:
    """The average log-probability inside the answer's ``` blocks; None without any."""
    text, inside = "", []
    for token, logprob in tokens:
        was_open = text.count("```") % 2 == 1
        text += token
        if was_open and text.count("```") % 2 == 1:
            inside.append(logprob)
    return sum(inside) / len(inside) if inside else None


def is_unsure(tokens: list[Token], limit: float | None) -> bool:
    """Whether the answer's code is likely wrong: its log-probability is at or below `limit` (None = don't check).
    False when it has no code, or no log-probabilities are known."""
    mean = code_logprob(tokens) if limit is not None else None
    if mean is None:
        return False
    log.info("code in the local answer: mean log-probability %.3f (limit %.3f)", mean, limit)
    return mean <= limit


class LLMUnavailable(Exception):
    """No answer from this model; the text says why, in words for the learner."""


TOO_SLOW = "the model took too long to answer (it is slow when the computer is low on free memory)"


OnText = Callable[[str], None]          # receives each new piece of the answer as it is written
StopAt = Callable[[str], "int | None"]  # where in the text so far the answer can end, or None


def _abort_response(resp) -> None:
    """Ends a read that's in progress on another thread. Closing the response alone doesn't
    interrupt a blocked read on Windows; shutting the socket down does."""
    try:
        resp.fp.raw._sock.shutdown(socket.SHUT_RDWR)  # CPython's http.client internals
    except (AttributeError, OSError):
        pass
    try:
        resp.close()
    except Exception:  # noqa: BLE001 - best effort from a timer thread
        pass


def _last_sentence_end(text: str) -> int:
    """Where the last complete sentence ends (its . ! or ?), or -1: half a sentence reads like a mistake."""
    if text.endswith((".", "!", "?")):
        return len(text) - 1
    return max(text.rfind(end) for end in (". ", "! ", "? ", ".\n"))


def _physical_cores() -> int:
    try:
        import psutil
        return max(1, psutil.cpu_count(logical=False) or 1)
    except ImportError:
        return max(1, (os.cpu_count() or 2) // 2)


class ServerBackend:
    """An already-running llama-server (OpenAI-compatible chat endpoint)."""

    name = "llama-server"

    @staticmethod
    def _health() -> int | None:
        """200 = ready, 503 = still loading the model, None = no server there."""
        try:
            with urlopen(re.sub(r"/v1/.*$", "/health", LLM_URL), timeout=1.5) as resp:
                return resp.status
        except HTTPError as exc:
            return exc.code
        except (URLError, OSError):
            return None

    def online(self) -> bool:
        """Also while the model loads (the first minute after starting the app): chat() waits for it."""
        return self._health() in (200, 503)

    def _wait_until_loaded(self, deadline: float) -> None:
        give_up = min(deadline, time.monotonic() + LOCAL_LOAD_TIMEOUT_S)
        while self._health() == 503:
            if time.monotonic() >= give_up:
                raise LLMUnavailable("the model is still loading; try again in a minute")
            time.sleep(1)

    def chat(self, messages: list[dict[str, str]], max_tokens: int, deadline: float,
             on_text: OnText | None = None, stop_at: StopAt | None = None,
             tokens: list[Token] | None = None, temperature: float = TEMPERATURE) -> str:
        """Streams the answer. With a finite deadline (warm-up only) it stops there, keeping
        whatever full sentences were written; with `math.inf` it waits for the whole answer.
        `tokens` receives each token with its log-probability.
        Closing the stream also tells llama-server to stop."""
        self._wait_until_loaded(deadline)
        body = json.dumps({
            "messages": messages, "max_tokens": max_tokens, "temperature": temperature, "stream": True,
            # Reuse the cached prompt prefix (system prompt) between requests: far less to re-read.
            "cache_prompt": True,
            **({"logprobs": True} if tokens is not None else {}),
        })
        req = Request(LLM_URL, data=body.encode("utf-8"), headers={"Content-Type": "application/json"})
        text, cut_off = "", False
        watchdog: threading.Timer | None = None
        try:
            # The socket timeout applies to each read separately (headers, then the first token...),
            # so on its own it could let a slow model run past the deadline twice over. A watchdog
            # closes the connection at the deadline, which ends any read in progress.
            bounded = math.isfinite(deadline)
            read_timeout = max(1.0, deadline - time.monotonic()) if bounded else LOCAL_STALL_TIMEOUT_S
            with urlopen(req, timeout=read_timeout) as resp:
                if bounded:
                    watchdog = threading.Timer(max(0.0, deadline - time.monotonic()), _abort_response, args=(resp,))
                    watchdog.daemon = True
                    watchdog.start()
                for raw in resp:
                    line = raw.decode("utf-8", errors="replace").strip()
                    if line.startswith("data:"):
                        payload = line[5:].strip()
                        if payload == "[DONE]":
                            break
                        choice = json.loads(payload)["choices"][0]
                        delta = choice.get("delta", {})
                        if tokens is not None:
                            tokens += [(t["token"], t["logprob"]) for t in (choice.get("logprobs") or {}).get("content") or []]
                        piece = delta.get("content") or ""
                        text += piece
                        if stop_at and (end := stop_at(text)) is not None:
                            text = text[:end]
                            break  # leaving the `with` closes the connection; llama-server stops
                        if on_text and piece:
                            on_text(piece)
                    if time.monotonic() > deadline:
                        cut_off = True
                        break  # leaving the `with` closes the connection; llama-server stops
            if time.monotonic() > deadline and not cut_off:
                cut_off = True  # the watchdog ended the stream
        except (URLError, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
            if not text.strip():
                reason = str(getattr(exc, "reason", exc)) or "no answer"
                if "timed out" in reason.lower() or time.monotonic() >= deadline:
                    reason = ("the local model stopped responding" if not math.isfinite(deadline)
                              else TOO_SLOW)
                raise LLMUnavailable(reason) from exc
            cut_off = True
        finally:
            if watchdog:
                watchdog.cancel()
        text = text.strip()
        if cut_off:
            end = _last_sentence_end(text)
            if end < 15:
                raise LLMUnavailable(TOO_SLOW)
            text = text[: end + 1]
        if not text:
            raise LLMUnavailable("the model returned an empty answer")
        return text

    def warm_up(self, system: str, max_wait_s: float = 600) -> None:
        """Once llama-server is up, sends one tiny request: it pulls the model's weights into memory
        and caches the shared system-prompt prefix, so the learner's first question isn't the slow one."""
        started = time.monotonic()
        while time.monotonic() - started < max_wait_s:
            if self._health() == 200:
                try:
                    t = time.monotonic()
                    self.chat([{"role": "system", "content": system}, {"role": "user", "content": "Say ready."}],
                              max_tokens=4, deadline=time.monotonic() + 120)
                    log.info("model warmed up in %.1f s", time.monotonic() - t)
                except LLMUnavailable as exc:
                    log.info("model warm-up didn't finish: %s", exc)
                return
            time.sleep(5)


class InProcessBackend:
    """The GGUF model loaded in this process with llama-cpp-python, on first use."""

    name = "llama-cpp-python"

    def __init__(self) -> None:
        self._llm = None
        self._load_error: str | None = None
        self._load_lock = threading.Lock()
        self._warned_memory = False

    def online(self) -> bool:
        return self._llm is not None

    def installed(self) -> bool:
        try:
            import llama_cpp  # noqa: F401
            return MODEL_PATH.is_file()
        except ImportError:
            return False

    def readiness(self) -> tuple[bool, str | None]:
        """Whether a request could use this backend now, and why not."""
        if self._llm is not None:
            return True, None
        if self._load_error:
            return False, self._load_error
        if not self.installed():
            return False, "llama-cpp-python is not installed" if MODEL_PATH.is_file() else f"model not found at {MODEL_PATH}"
        self._check_memory()  # warns only
        return True, None

    def _check_memory(self) -> None:
        """Logs a warning when free RAM looks too low for the model. It never refuses: the model
        is memory-mapped and still runs (slowly), and the learner would rather wait than get nothing."""
        try:
            import psutil
        except ImportError:
            return  # can't check; llama.cpp maps the file lazily, so this is usually fine
        model_bytes = MODEL_PATH.stat().st_size
        # Weights (memory-mapped) + KV cache and scratch (~0.15 MB per context token) + headroom.
        needed = model_bytes + N_CTX * 150_000 + 300 * 2**20
        available = psutil.virtual_memory().available
        if available < needed and not self._warned_memory:
            self._warned_memory = True
            log.warning("low free memory for the model (%.1f GB free, about %.1f GB wanted); "
                        "answers will be slow", available / 2**30, needed / 2**30)

    def _load(self):
        with self._load_lock:
            if self._llm is not None:
                return self._llm
            if self._load_error:
                raise LLMUnavailable(self._load_error)
            try:
                from llama_cpp import Llama
            except ImportError as exc:
                raise LLMUnavailable("llama-cpp-python is not installed (see rag/README.md)") from exc
            if not MODEL_PATH.is_file():
                raise LLMUnavailable(f"model not found at {MODEL_PATH}")
            self._check_memory()
            started = time.monotonic()
            try:
                self._llm = Llama(
                    model_path=str(MODEL_PATH),
                    n_ctx=N_CTX,
                    n_threads=_physical_cores(),
                    n_batch=256,
                    n_gpu_layers=GPU_LAYERS,
                    use_mmap=True,
                    use_mlock=False,
                    verbose=False,
                )
            except Exception as exc:  # bad file, unsupported architecture, out of memory
                self._load_error = f"model failed to load: {exc}"
                raise LLMUnavailable(self._load_error) from exc
            log.info("model loaded in %.1f s (%s, ctx %d, %d threads)",
                     time.monotonic() - started, MODEL_PATH.name, N_CTX, _physical_cores())
            return self._llm

    def chat(self, messages: list[dict[str, str]], max_tokens: int, deadline: float,
             on_text: OnText | None = None, stop_at: StopAt | None = None,
             tokens: list[Token] | None = None, temperature: float = TEMPERATURE) -> str:
        """`tokens` stays empty: llama-cpp-python would need over 1 GB more memory to report them."""
        llm = self._load()
        text = ""
        try:
            for part in llm.create_chat_completion(messages=messages, max_tokens=max_tokens, temperature=temperature, stream=True):
                piece = part["choices"][0].get("delta", {}).get("content") or ""
                text += piece
                if stop_at and (end := stop_at(text)) is not None:
                    text = text[:end]
                    break
                if on_text and piece:
                    on_text(piece)
                if time.monotonic() > deadline:
                    break
        except Exception as exc:
            raise LLMUnavailable(f"generation failed: {exc}") from exc
        text = text.strip()
        if not text:
            raise LLMUnavailable("the model returned an empty answer")
        return text


class CloudBackend:
    """Gemini over plain HTTPS (no extra packages). Skipped when there's no key, no internet, or
    it failed recently, so being offline never adds a delay to every request."""

    name = "gemini"

    def __init__(self) -> None:
        self._key = env_value("GEMINI_API_KEY")
        self._reachable: tuple[float, bool] | None = None  # (checked at, result)
        self._cooldown_until = 0.0
        self.last_error: str | None = None

    @property
    def configured(self) -> bool:
        return CLOUD_MODE != "off" and bool(self._key)

    def reachable(self) -> bool:
        """A quick TCP connect to the API host, cached for 30 s (15 s when it failed)."""
        now = time.monotonic()
        if self._reachable and now - self._reachable[0] < (30 if self._reachable[1] else 15):
            return self._reachable[1]
        try:
            socket.create_connection((CLOUD_HOST, 443), timeout=1.5).close()
            ok = True
        except OSError:
            ok = False
        self._reachable = (now, ok)
        return ok

    def usable(self) -> bool:
        return self.configured and time.monotonic() >= self._cooldown_until and self.reachable()

    def _fail(self, reason: str, cooldown_s: float) -> LLMUnavailable:
        self.last_error = reason
        self._cooldown_until = time.monotonic() + cooldown_s
        log.info("cloud AI unavailable for %d s: %s", cooldown_s, reason)
        return LLMUnavailable(reason)

    def chat(self, messages: list[dict[str, str]], max_tokens: int, deadline: float) -> str:
        system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
        contents = [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
                    for m in messages if m["role"] != "system"]
        body = json.dumps({
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": TEMPERATURE, "thinkingConfig": CLOUD_THINKING},
        })
        req = Request(f"https://{CLOUD_HOST}/v1beta/models/{CLOUD_MODEL}:generateContent", data=body.encode("utf-8"),
                      headers={"Content-Type": "application/json", "x-goog-api-key": self._key or ""})
        try:
            try:
                resp = urlopen(req, timeout=max(1.0, deadline - time.monotonic()))
            except HTTPError as exc:
                if exc.code not in (500, 503) or deadline - time.monotonic() < 5:
                    raise
                exc.close()
                time.sleep(1)  # "overloaded" usually passes at once: one more try
                resp = urlopen(req, timeout=max(1.0, deadline - time.monotonic()))
            with resp:
                data = json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            details = ""
            try:  # read and close the error body now, so it isn't left for the garbage collector
                details = exc.read().decode("utf-8", errors="replace")
                exc.close()
            except (OSError, ValueError):
                pass
            if exc.code == 404:
                raise self._fail(f"Google no longer offers the model {CLOUD_MODEL}; set SEEC_CLOUD_MODEL to a current one", 600) from exc
            # A wrong key is also reported as 400, like a request the model doesn't accept.
            if exc.code in (401, 403) or (exc.code == 400 and "api key" in details.lower()):
                raise self._fail(f"the online AI service rejected the API key (HTTP {exc.code})", 600) from exc
            if exc.code == 429:
                raise self._fail("the online AI service's usage limit is reached for now (HTTP 429)", 300) from exc
            raise self._fail(f"the online AI service had an error (HTTP {exc.code})", 60) from exc
        except (URLError, OSError, ValueError) as exc:
            self._reachable = None  # check the connection again next time
            reason = str(getattr(exc, "reason", exc))
            raise self._fail("the online AI service took too long" if "timed out" in reason.lower() else "no internet connection", 30) from exc
        try:
            candidate = data["candidates"][0]
            text = "".join(p.get("text", "") for p in candidate["content"]["parts"]).strip()
        except (KeyError, IndexError, TypeError) as exc:
            raise self._fail("the online AI service returned no answer", 30) from exc
        if candidate.get("finishReason") == "MAX_TOKENS":
            end = _last_sentence_end(text)
            text = text[: end + 1] if end > 15 else text
        if not text:
            raise self._fail("the online AI service returned an empty answer", 30)
        self.last_error = None
        return text


class Tutor:
    """Cloud first when available, then the local model (one local request at a time)."""

    def __init__(self) -> None:
        self.cloud = CloudBackend()
        self.server = ServerBackend()
        self.inprocess = InProcessBackend()
        self._busy = threading.Lock()

    def backend(self):
        if LLM_BACKEND == "off":
            return None
        if LLM_BACKEND == "server":
            return self.server
        if LLM_BACKEND == "inprocess":
            return self.inprocess
        if self.inprocess.online():
            return self.inprocess
        if self.server.online():
            return self.server
        return self.inprocess if self.inprocess.installed() else None

    def status(self) -> dict[str, Any]:
        backend = self.backend()
        reason = None
        if backend is None:
            local_online, reason = False, "no model available"
        elif backend is self.inprocess:
            local_online, reason = self.inprocess.readiness()
        else:
            local_online = backend.online()
            reason = None if local_online else f"no answer from {LLM_URL}"
        cloud_usable = self.cloud.usable()
        if not self.cloud.configured:
            cloud_reason = "it is turned off in the settings" if CLOUD_MODE == "off" else "no API key is set for it"
        elif cloud_usable:
            cloud_reason = None
        else:
            cloud_reason = self.cloud.last_error or "no internet connection"
        return {
            # "cloud" when Gemini will answer, "local" when only the on-device model can, else "none".
            "activeMode": "cloud" if cloud_usable else "local" if local_online else "none",
            "online": cloud_usable or local_online,
            "reason": None if cloud_usable or local_online else reason,
            "cloud": {"configured": self.cloud.configured, "available": cloud_usable, "model": CLOUD_MODEL, "reason": cloud_reason},
            "local": {"backend": backend.name if backend else None, "online": local_online, "reason": reason,
                      "loaded": self.inprocess.online(), "model": MODEL_PATH.name},
            # Kept for older frontends:
            "backend": "gemini" if cloud_usable else backend.name if backend else None,
            "mode": LLM_BACKEND,
        }

    def ask(self, messages: list[dict[str, str]], max_tokens: int, deadline_s: float,
            cloud_timeout_s: float, prefer: str = "auto",
            on_text: OnText | None = None, stop_at: StopAt | None = None,
            tokens: list[Token] | None = None, temperature: float = TEMPERATURE) -> tuple[str, str]:
        """Answers with Gemini when it's usable, else (or if it fails) with the local model.
        prefer="local" (the learner picked Local Offline Mode) always uses the local model;
        prefer="cloud" never does (it raises instead).
        `on_text`, `stop_at`, `tokens` (for is_unsure) and `temperature` apply to the local model
        only: Gemini answers in one piece, quickly.
        Returns (text, mode) where mode is "cloud" or "local"."""
        deadline = time.monotonic() + deadline_s
        cloud_error = None
        if prefer != "local" and self.cloud.usable():
            try:
                cloud_deadline = min(deadline - 2, time.monotonic() + cloud_timeout_s)  # Online mode keeps its timeout
                return self.cloud.chat(messages, max_tokens, cloud_deadline), "cloud"
            except LLMUnavailable as exc:
                cloud_error = exc  # fall through to the local model, same request
        if prefer == "cloud":
            raise cloud_error or LLMUnavailable(self.cloud.last_error or "the online AI service can't be used now")

        backend = self.backend()
        if backend is None:
            raise LLMUnavailable(f"{cloud_error}; and no local model is available" if cloud_error else
                                 "no model available (start the app's llama-server or install llama-cpp-python)")
        # One request at a time: a laptop CPU can't run two generations usefully.
        # With no deadline, a second question simply waits its turn.
        acquired = (self._busy.acquire() if not math.isfinite(deadline)
                    else self._busy.acquire(timeout=max(0.0, deadline - time.monotonic() - 1)))
        if not acquired:
            raise LLMUnavailable("the tutor is busy with another question")
        # The request runs on a worker; with a finite deadline the learner gets an answer (or the
        # fallback) at the deadline even if a read is still blocked.
        outcome: dict[str, Any] = {}

        def work() -> None:
            try:
                outcome["text"] = backend.chat(fit_to_context(messages, max_tokens), max_tokens, deadline,
                                               on_text, stop_at, tokens, temperature)
            except BaseException as exc:  # noqa: BLE001 - handed back to the caller below
                outcome["error"] = exc
            finally:
                self._busy.release()

        worker = threading.Thread(target=work, name="local-llm", daemon=True)
        worker.start()
        worker.join(timeout=max(0.0, deadline - time.monotonic()) + 0.3 if math.isfinite(deadline) else None)
        if "text" in outcome:
            return outcome["text"], "local"
        error = outcome.get("error")
        if isinstance(error, LLMUnavailable) or (error and not isinstance(error, Exception)):
            raise error  # the second kind comes from on_text: the learner no longer wants the answer
        raise LLMUnavailable(TOO_SLOW) from error


def fit_to_context(messages: list[dict[str, str]], max_tokens: int) -> list[dict[str, str]]:
    """Keeps the prompt inside N_CTX (≈3.5 characters per token) by dropping old turns first."""
    budget_chars = int((N_CTX - max_tokens - 64) * 3.5)
    system, turns = messages[0], messages[1:]
    while turns and len(system["content"]) + sum(len(m["content"]) for m in turns) > budget_chars and len(turns) > 1:
        turns = turns[1:]
    overflow = len(system["content"]) + sum(len(m["content"]) for m in turns) - budget_chars
    if overflow > 0:
        system = {**system, "content": system["content"][: max(400, len(system["content"]) - overflow)]}
    return [system, *turns]
