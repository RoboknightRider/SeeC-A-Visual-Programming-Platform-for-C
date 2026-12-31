#!/usr/bin/env python3
"""
rag_server.py — SeeC's local AI tutor backend (FastAPI).

  GET  /api/tutor/health                     knowledge base, retrieval, model and compiler status
  GET  /api/tutor/levels/{level_id}/theory   the W3Schools theory section for a level
  POST /api/tutor/hint                       a short, context-aware hint for the current step
  POST /api/tutor/chat                       chat with the tutor, grounded in retrieved docs
  POST /api/validate-step                    check a tutorial step; "execute" steps compile and
                                             run the learner's C code (see compiler.py)

Retrieval for chat goes from fast and local to slow and online, and stops at the first that fits:
  0. A compile error in the learner's program is explained from the compiler's own message.
  1. guide_cards.GuideCards: SeeC's guide cards and node registry (a few ms). When the local model
     would answer and a card is a clear match, the card itself is the answer: no model, no waiting.
  2. rag_pipeline.Retriever: passages from the lessons, which include their W3Schools theory.
  3. web_search.WebSearcher, local model only and only for a C question the first two don't cover:
     the topic's W3Schools page (saved for offline use), else another trusted C reference site.
C code the local model writes is compiled before the learner relies on it (answer_check.py).
SEEC_GUIDE_ANSWERS=off always lets the model write the answer; SEEC_WEB_SEARCH=off stops step 3.

Which model answers (Gemini online, or a small one on this computer) is decided in llm.py; the
levels and the step checks are in steps.py.

Run:  npm run tutor-server     (or: python rag/rag_server.py)
Setup and environment variables: rag/README.md
"""

from __future__ import annotations

import copy
import json
import logging
import queue
import re
import threading
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Annotated, Any, Callable, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import answer_check
import compiler
from error_reply import compile_error_reply
from guide_cards import COVERED, NUMBER_RE, RELATED, GuideCards
from llm import LLM_BACKEND, MIN_LOGPROB, TEMPERATURE, LLMUnavailable, Token, Tutor, fit_to_context, is_unsure
from rag_pipeline import Retriever, _cut, env_value
from steps import (
    ValidateStepRequest, check_canvas_step, describe_step, execute_result, get_level, get_step, levels, static_hint,
)
from web_search import WebSearcher, about_c, build_web_context, mode_allows, needs_web, outside_seec

log = logging.getLogger("rag_server")

SCRIPT_DIR = Path(__file__).resolve().parent

# Speed on a low-RAM laptop: on CPU, reading the prompt costs about as much as writing the answer,
# so both are kept small. The local model has NO deadline: it may take a minute or more on a
# memory-starved laptop, and the frontend waits (showing "Generating response...") for the answer.
HINT_CLOUD_TIMEOUT_S = 6       # Online mode gets this long, then the local model takes over
CHAT_CLOUD_TIMEOUT_S = 15      # room for a full explanation
HINT_MAX_TOKENS = 150
# Chat answers explain a concept, so they get room: a few short paragraphs and a small example.
# The local model writes slowly on a laptop CPU, so its answers are kept a bit shorter.
CHAT_MAX_TOKENS = 700
CHAT_MAX_TOKENS_LOCAL = 420
DETAILED_MAX_TOKENS = 1000     # the same two for a "detailed" answer
DETAILED_MAX_TOKENS_LOCAL = 600
# The learner's choice of answer length, told to the model; src/shared/ai.ts says the same.
LENGTH_NOTES = {
    "short": "Keep the explanation short: at most 80 words. If the question asks for a program, still write the whole program.",
    "normal": "",
    "detailed": "Explain this in more detail than usual, in up to 350 words.",
}
FIX_MAX_TOKENS = 260           # a corrected program, when the code in an answer doesn't compile
RAG_CHUNKS = 2                 # passages retrieved per question
RAG_CHUNK_CHARS = 450          # each passage trimmed to this
GUIDE_CHARS = 800              # the best guide card, in place of the passages
GUIDE_SECOND_CHARS = 400       # a second one, only when it matches nearly as well
GUIDE_ANSWERS = (env_value("SEEC_GUIDE_ANSWERS") or "on").lower() not in ("off", "0", "false", "no")
GUIDE_ONLINE = 4               # cards sent in Online mode, where a longer prompt costs little
HISTORY_ANSWER_CHARS = 700     # an earlier answer is cut to this; the local model reads slowly
CHAT_HISTORY_ONLINE = 12       # earlier messages sent in Online mode
CHAT_HISTORY_TURNS = 4         # earlier messages sent with a chat question
MAX_CODE_CHARS = 1500
MAX_CANVAS_CHARS = 800
MAX_ERROR_CHARS = 500

SYSTEM_PROMPT = (
    "You are the SeeC tutor. In SeeC, beginners build C programs from nodes connected by "
    "Prev, Next and Body handles. Answer simply and kindly in under 80 words. Point to the next "
    "action; don't give the whole solution."
)
# Questions in the Tutor tab want understanding, not just the next click.
CHAT_SYSTEM_PROMPT = (
    "You are the SeeC tutor, teaching C to a beginner. In SeeC, programs are built from nodes "
    "connected by Prev, Next and Body handles, and SeeC writes the matching C code.\n"
    "Answer the learner's question so they really understand it:\n"
    "1. Start with a direct answer in one or two plain sentences.\n"
    "2. Explain how it works, step by step, in simple words. Define any new term.\n"
    "3. Show a short but complete C program (with main) in a ```c block and say what it prints.\n"
    "4. Don't write node or wiring steps for that program: SeeC turns it into exact node steps itself "
    "and shows them under your answer. If you name a node, use only names from the list below.\n"
    "Use short paragraphs or a short list, about 120 to 250 words. Don't do the whole level for "
    "them; if they ask for the solution, explain the idea and the next step instead."
)


# --------------------------------------------------------------------------- #
# Requests
# --------------------------------------------------------------------------- #
class AISettings(BaseModel):
    """What the learner tuned in the app's Settings (AISettings in src/shared/ai.ts)."""
    answerLength: Literal["short", "normal", "detailed"] = "normal"
    codeCheckLimit: Annotated[float, Field(ge=-10, lt=0)] | Literal["off"] | None = None  # None = MIN_LOGPROB
    temperature: float = Field(default=TEMPERATURE, ge=0, le=1)
    guideCards: bool = True
    webLookup: bool = True

    def code_limit(self) -> float | None:
        """For is_unsure()."""
        if self.codeCheckLimit == "off":
            return None
        return MIN_LOGPROB if self.codeCheckLimit is None else self.codeCheckLimit


class LearnerContext(BaseModel):
    """What the learner's canvas and last run look like, sent with hints and chat."""
    code: str = Field(default="", max_length=compiler.MAX_SOURCE_BYTES)
    canvas: str = Field(default="", max_length=3000)            # summary of nodes and connections
    compilerErrors: str = Field(default="", max_length=4000)    # last compile/run failure, if any
    # The learner's choice in the Tutor tab: "auto" (Online mode when it works, else local) or "local".
    tutorMode: Literal["auto", "local"] = "auto"
    settings: AISettings = Field(default_factory=AISettings)

    def prompt_lines(self, roomy: bool = False) -> list[str]:
        """`roomy`: for Online mode, which reads a long program without slowing down."""
        room = 5 if roomy else 1
        lines = []
        if self.canvas.strip():
            lines.append(f"Their canvas:\n{self.canvas.strip()[:MAX_CANVAS_CHARS * room]}")
        if self.code.strip():
            lines.append(f"The C code SeeC generated from it:\n```c\n{self.code[:MAX_CODE_CHARS * room]}\n```")
        if self.compilerErrors.strip():
            lines.append(f"Their last run failed with:\n{self.compilerErrors.strip()[:MAX_ERROR_CHARS * room]}")
        return lines


class HintRequest(LearnerContext):
    levelId: str
    stepIndex: int = Field(ge=0)
    attempts: int = Field(default=0, ge=0)
    lastAction: str | None = Field(default=None, max_length=300)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=12_000)


class ChatRequest(LearnerContext):
    levelId: str | None = None
    stepIndex: int | None = Field(default=None, ge=0)
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)
    # Answer as NDJSON lines: {"event": "text", "text": ...} for each new piece the local model writes,
    # {"event": "stage", "stage": "checking" | "fixing"} while its code is checked, then
    # {"event": "result", ...the usual body...} with the finished answer, which replaces the pieces.
    stream: bool = False


# --------------------------------------------------------------------------- #
# Knowledge
# --------------------------------------------------------------------------- #
retriever = Retriever()
tutor = Tutor()
web = WebSearcher()
guides = GuideCards()


# C features SeeC has no node for, shared with the browser (src/services/nodeGuide.ts), which tells the
# learner so and shows no node steps.
NODE_GAPS = [(f["name"], re.compile(f["question"], re.I)) for f in json.loads(
    (SCRIPT_DIR / "node_gaps.json").read_text(encoding="utf-8"))["features"]]
GAP_NOTE = ("SeeC has no node for {names}, and the learner is told so above your answer. Teach the concept instead: "
            "what it is, with an everyday comparison, when it is useful, then a short complete C program and what "
            "it prints. Don't name any nodes.")


def chat_prefix() -> str:
    """The part of the chat prompt that never changes. It comes first, so llama-server reads it once
    and reuses it; the list of real nodes therefore costs nothing after the first question."""
    return "\n".join(filter(None, [CHAT_SYSTEM_PROMPT, guides.names_line()]))


def covering_card(matches: list):
    """A guide card that can stand in for the model's answer, or None."""
    return next((m.entry for m in matches if m.entry.answer and m.coverage >= COVERED and m.exact >= 0.5), None)


def good_guides(matches: list) -> list:
    """The best guide card, plus a second one if it matches nearly as well ([] when none covers the topic).
    A whole program that only shares a few words with the question is left out: the small model would
    copy it ("print 1 to 5, one per line" gave a triangle of stars)."""
    return [m for m in matches if m.coverage >= COVERED and m.score >= 0.8 * matches[0].score
            and (m.entry.kind != "recipe" or m.exact >= RELATED)]


def other_numbers(question: str, cards: list) -> list[str]:
    """The question's numbers that the best card's own example doesn't use ([] when it has no example)."""
    if not cards or "```" not in cards[0].entry.context:
        return []
    return [n for n in dict.fromkeys(NUMBER_RE.findall(question)) if n not in cards[0].entry.numbers]


def copies_example(reply: str, card_text: str) -> bool:
    """Whether a program in the reply is the reference example, unchanged."""
    def programs(text: str) -> set[str]:
        return {re.sub(r"\s+", "", block[1]) for block in answer_check.BLOCK_RE.finditer(text)
                if answer_check.MAIN_RE.search(block[1])}
    return bool(programs(reply) & programs(card_text))


def guide_context(good: list, online: bool = False) -> str:
    """The reference text from good_guides()."""
    limits = (2000,) * GUIDE_ONLINE if online else (GUIDE_CHARS, GUIDE_SECOND_CHARS)
    return "\n\n".join(m.entry.context if len(m.entry.context) <= limit else _cut(m.entry.context, limit)
                       for m, limit in zip(good, limits))


# The question is about the learner's own program (so the local model should read it), not C in general.
OWN_PROGRAM_RE = re.compile(r"\b(my|mine|this|it|its|here|errors?|wrong|fix|canvas|output|step|now|next|stuck)\b"
                            r"|\bwhy (?:is|are|does|do|did|isn|doesn|don)|\bline \d|n't\b", re.I)

WEB_NOTE = ("The lessons above don't fully cover this question, so a passage from the web follows. Prefer the "
            "lessons where they apply; use the web passage only for what they don't cover, in your own words, "
            "without mentioning the web or a website. If it doesn't answer the question, say you aren't sure instead of guessing.")


# --------------------------------------------------------------------------- #
# App
# --------------------------------------------------------------------------- #
@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Index in the background so the server answers at once (keyword search meanwhile).
    threading.Thread(target=retriever.refresh, name="index", daemon=True).start()
    # Warm the app's llama-server as soon as it's up (it may still be loading the model).
    if LLM_BACKEND in ("auto", "server"):
        threading.Thread(target=tutor.server.warm_up, args=(chat_prefix(),), name="warm-up", daemon=True).start()
    yield


app = FastAPI(title="SeeC Tutor", version="2.0.0", lifespan=lifespan)
origins = ["http://localhost:3000", "http://127.0.0.1:3000"] + [
    o.strip() for o in (env_value("SEEC_TUTOR_ORIGINS") or "").split(",") if o.strip()
]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.get("/api/tutor/health")
def health() -> dict[str, Any]:
    llm = tutor.status()
    return {
        "ok": True,
        "levels": sum(1 for level in levels().values() if not level.get("taughtIn")),
        "retrieval": retriever.stats(),
        "guideCards": guides.stats(),
        "llm": llm,
        "llmOnline": llm["online"],  # kept for older frontends
        "compiler": {"gcc": compiler.find_gcc() is not None},
        "webSearch": web.status(),
    }


@app.get("/api/tutor/levels/{level_id}/theory")
def theory(level_id: str) -> dict[str, Any]:
    level = get_level(level_id)
    ref = level["w3schoolsReference"]
    doc = retriever.document(level_id)
    if doc:
        parts = [c.text.split("\n", 1)[1] for c in doc.chunks if c.section.startswith("Theory")]
        if parts:
            title = next(c.section for c in doc.chunks if c.section.startswith("Theory")).removeprefix("Theory: ")
            return {"levelId": level_id, "title": title, "markdown": "\n\n".join(parts),
                    "source": doc.meta.get("theory_source", "cache"), "url": ref["url"]}
    return {"levelId": level_id, "title": ref["topic"], "markdown": level["description"],
            "source": "metadata", "url": ref["url"]}


Emit = Callable[[dict[str, Any]], None]  # sends one event of a streamed answer


class ClientGone(BaseException):
    """The browser closed the connection. Not an Exception, so nothing on the way treats it as a failed answer."""


def _event_stream(work: Callable[[Emit], None]) -> StreamingResponse:
    """NDJSON lines from `work(emit)`, sent as they come."""
    events: queue.Queue[dict[str, Any] | None] = queue.Queue()
    gone = threading.Event()  # the browser stopped listening

    def emit(event: dict[str, Any]) -> None:
        if gone.is_set():
            raise ClientGone  # ends the model's answer too, so the next question needn't wait for it
        if event.get("text") != "":  # an empty piece only asks whether the browser still listens
            events.put(event)

    def run() -> None:
        try:
            work(emit)
        except ClientGone:
            log.info("the answer was stopped: the browser no longer wants it")
        except HTTPException as exc:
            events.put({"event": "error", "status": exc.status_code, "message": exc.detail})
        except Exception as exc:  # never leave the client waiting on a dead stream
            log.exception("the request failed")
            events.put({"event": "error", "status": 500, "message": f"The tutor server had a problem: {exc}"})
        finally:
            events.put(None)

    threading.Thread(target=run, name="seec-stream", daemon=True).start()

    def lines():
        while (event := events.get()) is not None:
            yield json.dumps(event) + "\n"

    class EventResponse(StreamingResponse):
        async def __call__(self, scope, receive, send) -> None:
            try:
                await super().__call__(scope, receive, send)
            finally:  # everything was sent, or the browser closed the connection
                gone.set()

        async def listen_for_disconnect(self, receive) -> None:
            await super().listen_for_disconnect(receive)
            gone.set()  # at once: __call__ only ends after the next event

    return EventResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-cache"})


@app.post("/api/tutor/hint")
def hint(req: HintRequest) -> dict[str, Any]:
    level = get_level(req.levelId)
    step = get_step(level, req.stepIndex)
    fallback = static_hint(step)
    # First request for a step: the written hint is instant and made for that step.
    if req.attempts == 0 and step.get("hint"):
        return {"hint": fallback, "source": "static", "mode": "written"}

    query = f"{step['instructionText']} {level['displayName']} {req.compilerErrors[:300]}"
    chunks = retriever.retrieve(query, req.levelId, k=RAG_CHUNKS)
    prompt = "\n".join([
        describe_step(level, req.stepIndex, step),
        *([f"The learner's last action: {req.lastAction}"] if req.lastAction else []),
        f"They have asked for help {req.attempts + 1} time(s) on this step.",
        *req.prompt_lines(),
        "",
        ("Explain the error in plain words and say which node or field to fix. " if req.compilerErrors.strip() else "")
        + "Give ONE short hint (max 2 sentences) for the very next action in SeeC. Don't solve the whole level.",
    ])
    reference = Retriever.build_context(chunks, RAG_CHUNKS * RAG_CHUNK_CHARS, per_chunk=RAG_CHUNK_CHARS)
    messages = [{"role": "system", "content": f"{SYSTEM_PROMPT}\n\nReference material:\n{reference}"},
                {"role": "user", "content": prompt}]
    tokens: list[Token] = []
    try:
        text, mode = tutor.ask(messages, max_tokens=HINT_MAX_TOKENS,
                               cloud_timeout_s=HINT_CLOUD_TIMEOUT_S, prefer=req.tutorMode, tokens=tokens,
                               temperature=req.settings.temperature)
        if mode == "local" and is_unsure(tokens, req.settings.code_limit()):
            return {"hint": fallback, "source": "static", "mode": "written",
                    "notice": "Offline AI wasn't sure of its answer, so this is the step's written hint."}
        return {"hint": text, "source": "ai", "mode": mode}
    except LLMUnavailable as exc:
        log.info("hint fell back to written text: %s", exc)
        return {"hint": fallback, "source": "static", "mode": "written",
                "notice": f"The AI tutor is unavailable: {exc}. This is the step's written hint."}


# --------------------------------------------------------------------------- #
# Chat
# --------------------------------------------------------------------------- #
@app.post("/api/tutor/chat")
def chat(req: ChatRequest) -> Any:
    level = get_level(req.levelId) if req.levelId else None
    if not req.stream:
        return answer_chat(req, level, lambda _event: None)
    return _event_stream(lambda emit: emit({"event": "result", **answer_chat(req, level, emit)}))


def answer_chat(req: ChatRequest, level: dict[str, Any] | None, emit: Emit) -> dict[str, Any]:
    question = req.messages[-1].content
    if req.tutorMode == "auto" and tutor.cloud.usable():
        try:
            return answer_online(req, level, question)
        except LLMUnavailable:
            pass  # start again as an offline question: a guide card may fit, and the prompt must be shorter
    return answer_offline(req, level, question, emit)


def answer_online(req: ChatRequest, level: dict[str, Any] | None, question: str) -> dict[str, Any]:
    found = find_knowledge(req, question, guides.find(question, k=GUIDE_ONLINE), online=True)
    messages = chat_messages(req, level, question, found, online=True)
    max_tokens = DETAILED_MAX_TOKENS if req.settings.answerLength == "detailed" else CHAT_MAX_TOKENS
    reply, mode = tutor.ask(messages, max_tokens=max_tokens, cloud_timeout_s=CHAT_CLOUD_TIMEOUT_S, prefer="cloud")
    return {"reply": answer_check.tidy(reply), "source": "ai", "mode": mode, "codeCheck": None, "codeNote": "",
            "references": found.references(), "webSources": [], "webLookup": "skipped"}


def answer_offline(req: ChatRequest, level: dict[str, Any] | None, question: str, emit: Emit) -> dict[str, Any]:
    """Ready-made answers first (instant), then the local model."""
    matches = guides.find(question, k=2)
    use_cards = GUIDE_ANSWERS and req.settings.guideCards
    if use_cards:
        earlier = [m.content for m in req.messages if m.role == "assistant"]
        if error_help := compile_error_reply(question, req.code, req.compilerErrors, earlier):
            return ready_reply(error_help, "compiler")
        if card := guides.direct_answer(question, matches, follow_up=len(req.messages) > 1):
            return guide_reply(card)

    found = find_knowledge(req, question, matches, online=False)
    messages = chat_messages(req, level, question, found, online=False)
    max_tokens = DETAILED_MAX_TOKENS_LOCAL if req.settings.answerLength == "detailed" else CHAT_MAX_TOKENS_LOCAL
    tokens: list[Token] = []
    try:
        first_reply, mode = tutor.ask(messages, max_tokens=max_tokens,
                                      cloud_timeout_s=CHAT_CLOUD_TIMEOUT_S, prefer="local",
                                      on_text=lambda piece: emit({"event": "text", "text": piece}),
                                      stop_at=answer_check.stop_at, tokens=tokens,
                                      temperature=req.settings.temperature)
    except LLMUnavailable as exc:
        # No model at all: a card on the topic still helps.
        if card := covering_card(matches):
            return guide_reply(card)
        raise HTTPException(status_code=503, detail=f"The local AI tutor is unavailable: {exc}.") from exc

    # Its code is likely wrong: a tested card on the topic is better (unless the learner wants other numbers
    # than the card's), else the answer is shown with a warning.
    limit = req.settings.code_limit()
    different = other_numbers(question, found.cards)
    unsure = is_unsure(tokens, limit)
    if unsure and use_cards and not different and (card := covering_card(matches)):
        return guide_reply(card)

    # The model's C code is compiled, and corrected once if it is wrong.
    fixed_tokens: list[Token] = []

    def fix(request: str) -> str | None:
        again = [*messages, {"role": "assistant", "content": first_reply}, {"role": "user", "content": request}]
        if fit_to_context(again, FIX_MAX_TOKENS) != again:
            return None  # the faulty program wouldn't fit in the prompt, so the model couldn't correct it
        try:
            return tutor.ask(again, max_tokens=FIX_MAX_TOKENS, cloud_timeout_s=CHAT_CLOUD_TIMEOUT_S, prefer="local",
                             on_text=lambda _piece: emit({"event": "text", "text": ""}), tokens=fixed_tokens)[0]
        except LLMUnavailable:
            return None

    reply, code_check, code_note = answer_check.finish(
        first_reply, fix, lambda stage: emit({"event": "stage", "stage": stage}), guides.node_names)
    if code_check == "fixed":
        unsure = is_unsure(fixed_tokens, limit)  # the first program is no longer in the answer
    if code_check == "failed":
        unsure = False  # the learner is told about a known mistake instead
    elif limit is not None and different and copies_example(reply, found.card_text):
        unsure = True  # it copied the example, which has other numbers than the learner asked for
    return {"reply": reply, "source": "ai", "mode": mode, "codeCheck": code_check, "codeNote": code_note, "unsure": unsure,
            "references": found.references(),
            "webSources": [p.source() for p in found.passages], "webLookup": found.web_lookup}


@dataclass
class Knowledge:
    """What the model gets to read for a question: guide cards, or else passages from the lessons and the web."""
    cards: list = field(default_factory=list)
    card_text: str = ""
    chunks: list = field(default_factory=list)
    passages: list = field(default_factory=list)
    # Tells the UI where the answer's knowledge came from: "guide" (a finished guide card), "compiler"
    # (the compiler's own message, explained), "live" / "cached" (a web page, fetched now / saved
    # earlier), "offline" (no internet: lessons only), "none" (nothing relevant found online),
    # "not-needed" (SeeC's own material covers it), "skipped" (Online mode or turned off).
    web_lookup: str = "skipped"

    def references(self) -> list[dict[str, Any]]:
        if self.card_text:
            return [{"nodeId": m.entry.id, "section": m.entry.title, "score": round(m.score, 2)} for m in self.cards]
        return [{"nodeId": c.node_id, "section": c.section, "score": c.score} for c in self.chunks]


def find_knowledge(req: ChatRequest, question: str, matches: list, online: bool) -> Knowledge:
    # 1. Guide cards: a few milliseconds.
    found = Knowledge(cards=good_guides(matches))
    found.card_text = guide_context(found.cards, online)
    # 2. The lessons, when no card covers the question.
    outside = outside_seec(question)
    if outside or not found.card_text:
        found.chunks = retriever.retrieve(f"{question} {req.compilerErrors[:300]}", req.levelId, k=RAG_CHUNKS)
    # 3. The web, when the lessons don't cover it either, it is about C, and the local model (which
    # knows less than Gemini) will answer. The page takes the second passage's place, so the prompt
    # stays the same size for the small model.
    if req.settings.webLookup and mode_allows(local_answers=not online):
        found.web_lookup = "not-needed"
        symbols = web.known_symbols()
        if outside or (not found.card_text and about_c(question, symbols) and needs_web(question, found.chunks, symbols)):
            result = web.lookup(question, k=1)
            found.passages, found.web_lookup = result.passages, result.status
    if found.passages:
        found.chunks, found.card_text = found.chunks[:RAG_CHUNKS - 1], ""
    return found


def chat_messages(req: ChatRequest, level: dict[str, Any] | None, question: str, found: Knowledge,
                  online: bool) -> list[dict[str, str]]:
    """The whole prompt: instructions, the learner's situation, reference material, the conversation."""
    system = [chat_prefix()]
    if level is None:
        system.append("The learner is building their own program on the canvas (no tutorial level is open).")
    else:
        system.append(f"The learner is playing the '{level['displayName']}' level.")
        if req.stepIndex is not None and req.stepIndex < len(level.get("tutorialSteps", [])):
            system.append(describe_step(level, req.stepIndex, level["tutorialSteps"][req.stepIndex]))
    # The local model reads slowly: leave the program out of a question that is not about it.
    if online or OWN_PROGRAM_RE.search(question):
        system += req.prompt_lines(roomy=online)
    if missing := [name for name, asked in NODE_GAPS if asked.search(question)]:
        system.append(GAP_NOTE.format(names=" and ".join(missing)))
    system.append("Reference material:\n" + (found.card_text or Retriever.build_context(
        found.chunks, RAG_CHUNKS * RAG_CHUNK_CHARS, per_chunk=RAG_CHUNK_CHARS)))
    if found.passages:
        system.append(WEB_NOTE + "\n" + build_web_context(found.passages))
    if online:
        system.append(guides.app_facts())

    history = [m.model_dump() for m in req.messages[-(CHAT_HISTORY_ONLINE if online else CHAT_HISTORY_TURNS):]]
    if not online:
        for message in history[:-1]:
            if len(message["content"]) > HISTORY_ANSWER_CHARS:
                message["content"] = _cut(message["content"], HISTORY_ANSWER_CHARS)
    # With the question, where a small model heeds it best and fit_to_context() can't cut it off.
    if note := LENGTH_NOTES[req.settings.answerLength]:
        history[-1]["content"] += f"\n\n({note})"
    if not online and found.card_text and (numbers := other_numbers(question, found.cards)):
        # Without this the small model copies the example, its numbers included.
        history[-1]["content"] += ("\n\n(The program in the reference material only solves a similar problem. Change it "
                                   f"to do exactly what I ask, with my numbers: {', '.join(numbers)}.)")
    return [{"role": "system", "content": "\n\n".join(system)}, *history]


def ready_reply(text: str, lookup: str, references: list[dict[str, str]] | None = None) -> dict[str, Any]:
    """An answer no model had to write. `lookup`: where it came from (see Knowledge.web_lookup)."""
    return {"reply": text, "source": "guide", "mode": "local",
            "references": references or [], "webSources": [], "webLookup": lookup}


def guide_reply(card) -> dict[str, Any]:
    """A finished guide card as the chat answer: written and tested in advance, so it is instant."""
    return ready_reply(card.answer, "guide", [{"nodeId": card.id, "section": card.title}])


# --------------------------------------------------------------------------- #
# Step checks
# --------------------------------------------------------------------------- #
@app.post("/api/validate-step")
def validate_step(req: ValidateStepRequest) -> Any:
    step = get_step(get_level(req.levelId), req.stepIndex)
    if step["stepType"] != "execute":
        return check_canvas_step(step, req)
    if req.code is None:
        raise HTTPException(status_code=422, detail="execute steps need 'code'")

    def run(on_stage: Callable[[str], None] | None = None) -> dict[str, Any]:
        return execute_result(step, compiler.compile_and_run(req.code, req.stdin, on_stage=on_stage))

    if not req.stream:
        return run()
    return _event_stream(lambda emit: emit(
        {"event": "result", **run(lambda stage: emit({"event": "stage", "stage": stage}))}))


class QuietHealthChecks(logging.Filter):
    """Drop access-log lines for successful /api/tutor/health checks (and their CORS preflights)."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args if isinstance(record.args, tuple) else ()
        # uvicorn's access record: (client, method, path, http_version, status_code)
        if len(args) == 5 and str(args[2]).startswith("/api/tutor/health"):
            return int(args[4]) >= 400
        return True


if __name__ == "__main__":
    import uvicorn
    import uvicorn.config

    logging.basicConfig(level=logging.INFO, format="%(levelname)-7s %(name)s: %(message)s")
    # The app checks /api/tutor/health about once a minute to show which AI is answering; logging
    # every check would bury the requests worth reading (chat, hints, step checks), so only a
    # failed health check is logged. SEEC_LOG_HEALTH=1 shows them all.
    log_config = copy.deepcopy(uvicorn.config.LOGGING_CONFIG)
    if env_value("SEEC_LOG_HEALTH") != "1":
        log_config.setdefault("filters", {})["quiet_health"] = {"()": QuietHealthChecks}
        log_config["handlers"]["access"]["filters"] = ["quiet_health"]
    uvicorn.run(app, host="127.0.0.1", port=int(env_value("SEEC_TUTOR_PORT") or "8000"), log_config=log_config)
