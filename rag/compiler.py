#!/usr/bin/env python3
"""
compiler.py — compile and run a C snippet with GCC under tight limits.

Used by rag_server.py to check "execute" tutorial steps: the learner's generated code is
compiled, run with optional stdin, and its output returned (or the compiler's errors).

Containment, in layers (no single one is a full sandbox, so all of them apply):
  * Code screen     rejects calls a tutorial never needs: system/popen/exec*/fork, sockets,
                    Win32 process APIs, remove/rename/unlink, inline asm.
  * Fresh folder    each run gets its own temporary directory as cwd, deleted afterwards.
  * Clean env       the program sees only PATH (for the MinGW runtime), SystemRoot and TEMP.
  * Hard limits     compile 40 s, run 5 s, 64 KB of output, 64 KB of source.
  * OS limits       Windows: a Job Object (memory cap, a single process so it can't spawn,
                    everything killed on timeout); the process starts suspended and is
                    resumed only once it is inside the job.
                    Linux/macOS: rlimits (address space, CPU, file size, no new processes)
                    and its own process group, killed on timeout.
  * Concurrency     at most 2 compiles/runs at a time, so a laptop isn't swamped.

This is suitable for a local single-user tutor, not for running untrusted code from the
internet. GCC is found via $SEEC_GCC, then ./gcc/bin (the portable copy server.ts uses),
then PATH.

CLI:  python rag/compiler.py program.c [--stdin "5\n"]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, Literal

REPO_ROOT = Path(__file__).resolve().parent.parent
IS_WINDOWS = sys.platform == "win32"

MAX_SOURCE_BYTES = 64 * 1024
MAX_OUTPUT_BYTES = 64 * 1024
MAX_STDIN_BYTES = 16 * 1024
COMPILE_TIMEOUT_S = 40  # a cold first compile on a slow laptop (antivirus scanning GCC) can take 15 s+
RUN_TIMEOUT_S = 5
RUN_MEMORY_BYTES = 256 * 1024 * 1024
COMPILE_MEMORY_BYTES = 1024 * 1024 * 1024
_slots = threading.BoundedSemaphore(2)

Stage = Literal["policy", "compile", "run", "timeout", "output-limit", "done", "unavailable"]


@dataclass
class RunResult:
    ok: bool
    stage: Stage
    message: str
    compile_output: str = ""
    stdout: str = ""
    stderr: str = ""
    exit_code: int | None = None
    duration_ms: int = 0
    explanations: list[str] = field(default_factory=list)  # plain-language compiler errors

    def to_dict(self) -> dict:
        return asdict(self)


# --------------------------------------------------------------------------- #
# Code screen
# --------------------------------------------------------------------------- #
# Identifiers, not just calls: `int (*f)(const char *) = system;` must not slip through.
_BLOCKED = [
    (r"\bsystem\b", "system()"),
    (r"\b_?popen\b", "popen()"),
    (r"\b_?exec[lv]p?e?\b", "exec*()"),
    (r"\b(?:fork|vfork|_?spawn[lv]p?e?)\b", "starting processes"),
    (r"\b(?:CreateProcess\w*|ShellExecute\w*|WinExec)\b", "starting processes"),
    (r"\b(?:remove|rename|unlink|rmdir|_unlink|_rmdir)\b", "deleting or renaming files"),
    (r"\b(?:socket|connect|bind|WSAStartup)\b", "network access"),
    (r"#\s*include\s*<\s*(?:windows|winsock2?|ws2tcpip|sys/socket|netinet/[\w.]+|arpa/inet)\.h\s*>", "system headers"),
    (r"\b(?:__asm__|asm)\s*(?:volatile\s*)?\(", "inline assembly"),
    (r'\b(?:u8|[uUL])?R""', "raw strings"),  # a GCC extension that would hide code from this screen
]


# Comments and literals, so "system" in a printf message is fine. Matched in one pass, each from where
# it starts: a // inside a string is no comment, and the quote in '"' opens no string. A literal ends
# with its line, as it does for GCC.
_IGNORED_RE = re.compile(r"""//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'""", re.S)


def screen_source(code: str) -> str | None:
    """Returns why the code is refused, or None if it may run."""
    if len(code.encode("utf-8")) > MAX_SOURCE_BYTES:
        return f"The program is longer than {MAX_SOURCE_BYTES // 1024} KB."
    # GCC joins a line ending in a backslash with the next one, so `sys\` + `tem` is system too.
    stripped = _IGNORED_RE.sub(lambda m: '""' if m[0][0] in "\"'" else " ", re.sub(r"\\[ \t]*\r?\n", "", code))
    for pattern, what in _BLOCKED:
        if re.search(pattern, stripped):
            return f"For safety, tutorial programs can't use {what}."
    return None


def prepare_source(code: str) -> str:
    """Same prelude as server.ts's Run, so both produce the same result. The #line directive
    keeps GCC's line numbers matching the Generated Code panel despite the added includes."""
    prelude = ""
    if "#include <stdio.h>" not in code:
        prelude += "#include <stdio.h>\n"
    if "#include <stdlib.h>" not in code:
        prelude += "#include <stdlib.h>\n"
    return f'{prelude}#line 1 "program.c"\n{code}' if prelude else code


# GCC messages a beginner can't read, in plain words. {0}, {1}... are the regex groups. The table
# lives in plain_errors.json so the browser explains errors the same way (src/services/tutorApi.ts).
_PLAIN_ERRORS = [
    (rule["pattern"], rule["explanation"])
    for rule in json.loads((Path(__file__).resolve().parent / "plain_errors.json").read_text(encoding="utf-8"))["rules"]
]
_DIAG_RE = re.compile(r"^program\.c:(\d+):\d+: (?:fatal )?(error|warning): (.*)$", re.M)


def diagnose(output: str, limit: int = 3) -> list[tuple[int, str, bool]]:
    """(line, explanation, known) for the first few errors (warnings only if there are none). `known` is False when it's only GCC's own message."""
    diagnostics = [(int(m[1]), m[2], m[3]) for m in _DIAG_RE.finditer(output)]
    if not diagnostics and "undefined reference" in output:
        diagnostics = [(0, "error", line) for line in output.splitlines() if "undefined reference" in line]
    errors = [d for d in diagnostics if d[1] == "error"] or diagnostics
    found: list[tuple[int, str, bool]] = []
    for line, _kind, text in errors:
        known = True
        for pattern, template in _PLAIN_ERRORS:
            m = re.search(pattern, text)
            if m:
                groups = [g for g in m.groups() if g is not None]
                explanation = template.format(*groups, line=line)
                break
        else:
            explanation, known = (f"Line {line}: {text}" if line else text), False
        if all(explanation != other for _l, other, _k in found):
            found.append((line, explanation, known))
        if len(found) >= limit:
            break
    return found


# --------------------------------------------------------------------------- #
# Finding GCC
# --------------------------------------------------------------------------- #
def find_gcc() -> str | None:
    candidates = [os.environ.get("SEEC_GCC"), str(REPO_ROOT / "gcc" / "bin" / ("gcc.exe" if IS_WINDOWS else "gcc"))]
    return next((c for c in candidates if c and Path(c).is_file()), None) or shutil.which("gcc")


# --------------------------------------------------------------------------- #
# OS containment
# --------------------------------------------------------------------------- #
if IS_WINDOWS:
    import ctypes
    from ctypes import wintypes

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _ntdll = ctypes.WinDLL("ntdll")

    class _IO_COUNTERS(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in (
            "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
            "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class _BASIC_LIMITS(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD),
        ]

    class _EXTENDED_LIMITS(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", _BASIC_LIMITS), ("IoInfo", _IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    _kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    _kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]

    _KILL_ON_JOB_CLOSE = 0x2000
    _DIE_ON_UNHANDLED_EXCEPTION = 0x400
    _LIMIT_ACTIVE_PROCESS = 0x8
    _LIMIT_PROCESS_MEMORY = 0x100
    _CREATE_SUSPENDED = 0x4
    _CREATE_NO_WINDOW = 0x08000000

    class _Job:
        """A Job Object: everything in it dies when the job is closed."""

        def __init__(self, memory_bytes: int, single_process: bool):
            self.handle = _kernel32.CreateJobObjectW(None, None)
            if not self.handle:
                raise OSError(ctypes.get_last_error(), "CreateJobObject failed")
            info = _EXTENDED_LIMITS()
            flags = _KILL_ON_JOB_CLOSE | _DIE_ON_UNHANDLED_EXCEPTION | _LIMIT_PROCESS_MEMORY
            if single_process:
                flags |= _LIMIT_ACTIVE_PROCESS
                info.BasicLimitInformation.ActiveProcessLimit = 1
            info.BasicLimitInformation.LimitFlags = flags
            info.ProcessMemoryLimit = memory_bytes
            if not _kernel32.SetInformationJobObject(self.handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
                self.close()
                raise OSError(ctypes.get_last_error(), "SetInformationJobObject failed")

        def adopt_and_resume(self, proc: subprocess.Popen) -> None:
            handle = int(proc._handle)  # noqa: SLF001 — the documented way to reach the process handle
            if not _kernel32.AssignProcessToJobObject(self.handle, handle):
                proc.kill()
                raise OSError(ctypes.get_last_error(), "AssignProcessToJobObject failed")
            _ntdll.NtResumeProcess(handle)

        def close(self) -> None:
            if self.handle:
                _kernel32.CloseHandle(self.handle)
                self.handle = None
else:
    import resource
    import signal


def _posix_limits(memory_bytes: int, cpu_seconds: int, single_process: bool):
    def apply():  # runs in the child between fork and exec
        os.setsid()
        resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds + 1))
        resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_OUTPUT_BYTES * 4, MAX_OUTPUT_BYTES * 4))
        if single_process and hasattr(resource, "RLIMIT_NPROC"):
            resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
    return apply


# --------------------------------------------------------------------------- #
# Running a process with limits
# --------------------------------------------------------------------------- #
@dataclass
class _Proc:
    exit_code: int | None
    stdout: bytes
    stderr: bytes
    timed_out: bool
    truncated: bool


def _run_limited(cmd: list[str], *, cwd: str, env: dict[str, str], stdin: bytes, timeout: float,
                 memory_bytes: int, single_process: bool) -> _Proc:
    job = None
    kwargs: dict = {}
    if IS_WINDOWS:
        job = _Job(memory_bytes, single_process)
        kwargs["creationflags"] = _CREATE_SUSPENDED | _CREATE_NO_WINDOW
    else:
        kwargs["preexec_fn"] = _posix_limits(memory_bytes, int(timeout) + 1, single_process)

    try:
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, **kwargs)
    except OSError:
        if job:
            job.close()
        raise
    try:
        if job:
            job.adopt_and_resume(proc)

        buffers = {"out": bytearray(), "err": bytearray()}
        overflow = threading.Event()

        def pump(stream, key):
            while chunk := stream.read(4096):
                room = MAX_OUTPUT_BYTES - len(buffers["out"]) - len(buffers["err"])
                if room <= 0:
                    overflow.set()
                    break
                buffers[key] += chunk[:room]
            stream.close()

        readers = [threading.Thread(target=pump, args=(proc.stdout, "out"), daemon=True),
                   threading.Thread(target=pump, args=(proc.stderr, "err"), daemon=True)]
        def feed():
            try:
                if stdin:
                    proc.stdin.write(stdin)
                proc.stdin.close()
            except OSError:
                pass  # the program exited without reading its input

        # On a thread too: writing waits for as long as the program doesn't read, and the time limit must still apply.
        for t in [*readers, threading.Thread(target=feed, daemon=True)]:
            t.start()

        deadline = time.monotonic() + timeout
        timed_out = False
        while proc.poll() is None:
            if overflow.is_set():
                break
            if time.monotonic() > deadline:
                timed_out = True
                break
            time.sleep(0.02)
        if proc.poll() is None:
            _kill(proc, job)
        proc.wait(timeout=5)
        for r in readers:
            r.join(timeout=2)
        return _Proc(proc.returncode, bytes(buffers["out"]), bytes(buffers["err"]), timed_out, overflow.is_set())
    finally:
        if proc.poll() is None:
            _kill(proc, job)
        if job:
            job.close()  # kills anything left in the job


def _kill(proc: subprocess.Popen, job) -> None:
    try:
        if job:
            job.close()
        elif not IS_WINDOWS:
            os.killpg(proc.pid, signal.SIGKILL)
        proc.kill()
    except (ProcessLookupError, OSError):
        pass


def _clean_env(gcc: str, workdir: str) -> dict[str, str]:
    path = [str(Path(gcc).parent)]  # MinGW runtime DLLs live next to gcc
    env = {"TEMP": workdir, "TMP": workdir, "TMPDIR": workdir, "LANG": "C"}
    if IS_WINDOWS:
        system_root = os.environ.get("SystemRoot", r"C:\Windows")
        path.append(str(Path(system_root) / "System32"))
        env["SystemRoot"] = system_root
    else:
        path += ["/usr/bin", "/bin"]
    env["PATH"] = os.pathsep.join(path)
    return env


# Crash codes a beginner can't read: Windows NTSTATUS values and POSIX signals (negative).
_CRASHES = {
    0xC0000005: "it read or wrote memory it doesn't own (for example a NULL or uninitialised pointer)",
    0xC00000FD: "of a stack overflow (often recursion that never stops)",
    0xC0000094: "of an integer division by zero",
    0xC000001D: "of an illegal instruction",
    0xC0000409: "a buffer was overrun (for example writing past the end of an array)",
    0xC0000017: "it ran out of memory",
    -11: "it read or wrote memory it doesn't own (for example a NULL or uninitialised pointer)",
    -8: "of a math error such as division by zero",
    -6: "it called abort() (often after a failed check)",
    -9: "it was killed (for example for using too much memory)",
}


def _crash_reason(code: int) -> str | None:
    """Why the program crashed; None when `code` isn't a crash. Windows may report its codes as negative numbers."""
    return _CRASHES.get(code & 0xFFFFFFFF if IS_WINDOWS else code)


def describe_exit(code: int) -> str:
    reason = _crash_reason(code)
    return f"The program crashed because {reason}." if reason else f"The program exited with code {code}."


# --------------------------------------------------------------------------- #
# Plain-language explanations for failures that aren't compiler errors
# --------------------------------------------------------------------------- #
def explain_compile_timeout() -> list[str]:
    return [
        "GCC, the C compiler, was too slow this time. That is almost never a mistake in your code.",
        "It usually happens on the first compile after the computer starts, or while an antivirus "
        "scans the new program. Press Run & check again: the second try is normally much faster.",
    ]


def explain_run_timeout(code: str, stdin: str, seconds: float) -> list[str]:
    tips: list[str] = []
    if re.search(r"\bscanf\s*\(", code) and not stdin.strip():
        tips.append("It uses scanf, so it was probably waiting for you to type something. "
                    "Type the value in the Program input box, then press Run & check again.")
    if re.search(r"\b(?:while|for)\s*\(|\bdo\b", code):
        tips.append("If it has a loop, the loop probably never ends: make sure its condition becomes false, "
                    "for example that the counter is increased (i++) inside the loop.")
    return tips or [f"A normal tutorial program finishes in well under {seconds:g} seconds, so something in it "
                    "never stops. Look for a part that repeats forever or waits for something."]


def explain_output_limit() -> list[str]:
    return ["That much text usually means a loop never ends and keeps printing. "
            "Check that the loop's condition becomes false, for example that its counter is increased."]


def explain_exit(code: int) -> list[str]:
    if _crash_reason(code):
        return ["It compiled fine, so the problem happens while it runs, not in the C syntax.",
                "Check array indexes (they start at 0 and stop one before the size), and that every pointer "
                "points at memory from malloc before you use it."]
    return [f"main finished with code {code} instead of 0. In C, return 0 at the end of main means "
            "\"everything went well\"; any other number reports a problem. Check the Return node in main."]


def explain_policy() -> list[str]:
    return ["Tutorial programs run on your computer, so a few things that could change files or "
            "start other programs are switched off. Remove that part of the code and try again."]


def _decode(data: bytes, workdir: str) -> str:
    text = data.decode("utf-8", errors="replace").replace("\r\n", "\n")
    # Show "program.c:3:5: error ..." instead of the temporary folder's path.
    return text.replace(workdir + os.sep, "").replace(workdir.replace("\\", "/") + "/", "")


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def compile_and_run(code: str, stdin: str = "", run_timeout: float = RUN_TIMEOUT_S,
                    on_stage: Callable[[str], None] | None = None, run: bool = True) -> RunResult:
    """`on_stage("compiling")` / `on_stage("running")` report progress (the UI shows it live).
    Every failure carries plain-language `explanations` for a beginner.
    `run=False` only compiles."""
    try:
        return _compile_and_run(code, stdin, run_timeout, on_stage or (lambda _s: None), run)
    except OSError as exc:  # such as an antivirus that blocks the new program
        return RunResult(False, "unavailable", f"The computer didn't let the program start ({exc.strerror or exc}).", explanations=[
            "This is not a mistake in your code. An antivirus may have stopped the new program: press Run & check again, "
            "and if it keeps happening, allow SeeC's folder in the antivirus."])


def _compile_and_run(code: str, stdin: str, run_timeout: float, stage: Callable[[str], None], run: bool) -> RunResult:
    started = time.monotonic()
    elapsed = lambda: int((time.monotonic() - started) * 1000)  # noqa: E731

    refusal = screen_source(code)
    if refusal:
        return RunResult(False, "policy", refusal, explanations=explain_policy())
    stdin_bytes = stdin.encode("utf-8")
    if len(stdin_bytes) > MAX_STDIN_BYTES:
        message = f"Input is longer than {MAX_STDIN_BYTES // 1024} KB."
        return RunResult(False, "policy", message, explanations=[message + " Type less in the Program input box."])
    gcc = find_gcc()
    if not gcc:
        return RunResult(False, "unavailable", "GCC was not found. Put a portable GCC in ./gcc or set SEEC_GCC.",
                         explanations=["SeeC couldn't find GCC, the C compiler, on this computer, so the code can't be "
                                       "compiled. This isn't a problem with your program: put a portable GCC in the "
                                       "gcc folder of SeeC (or set SEEC_GCC) and restart the tutor server."])

    stage("compiling")
    with _slots, tempfile.TemporaryDirectory(prefix="seec-run-", ignore_cleanup_errors=True) as workdir:
        source = Path(workdir) / "program.c"
        exe = Path(workdir) / ("program.exe" if IS_WINDOWS else "program")
        source.write_text(prepare_source(code), encoding="utf-8")
        env = _clean_env(gcc, workdir)

        compiled = _run_limited([gcc, source.name, "-o", exe.name, "-lm", "-fdiagnostics-color=never"],
                                cwd=workdir, env=env, stdin=b"", timeout=COMPILE_TIMEOUT_S,
                                memory_bytes=COMPILE_MEMORY_BYTES, single_process=False)
        compile_output = _decode(compiled.stdout + compiled.stderr, workdir).strip()
        if compiled.timed_out:
            return RunResult(False, "compile", f"Compiling took longer than {COMPILE_TIMEOUT_S} s, so it was stopped.",
                             compile_output, duration_ms=elapsed(), explanations=explain_compile_timeout())
        if compiled.exit_code != 0 or not exe.exists():
            explanations = [text for _line, text, _known in diagnose(compile_output)] or [
                "GCC reported a problem it couldn't name in plain words. Open Compiler output below and look at "
                "the first line that says error: it names the line number to check."]
            message = "The program didn't compile. " + explanations[0]
            return RunResult(False, "compile", message, compile_output, exit_code=compiled.exit_code,
                             duration_ms=elapsed(), explanations=explanations)

        if not run:
            return RunResult(True, "done", "The program compiles.", compile_output, duration_ms=elapsed())
        stage("running")
        ran = _run_limited([str(exe)], cwd=workdir, env=env, stdin=stdin_bytes, timeout=run_timeout,
                           memory_bytes=RUN_MEMORY_BYTES, single_process=True)
        stdout, stderr = _decode(ran.stdout, workdir), _decode(ran.stderr, workdir)
        if ran.timed_out:
            return RunResult(False, "timeout", f"The program ran longer than {run_timeout:g} s, so it was stopped.",
                             compile_output, stdout, stderr, None, elapsed(),
                             explain_run_timeout(code, stdin, run_timeout))
        if ran.truncated:
            return RunResult(False, "output-limit", f"The program printed more than {MAX_OUTPUT_BYTES // 1024} KB, so it was stopped.",
                             compile_output, stdout, stderr, None, elapsed(), explain_output_limit())
        if ran.exit_code != 0:
            return RunResult(False, "run", describe_exit(ran.exit_code),
                             compile_output, stdout, stderr, ran.exit_code, elapsed(), explain_exit(ran.exit_code))
        return RunResult(True, "done", "The program ran successfully.", compile_output, stdout, stderr, 0, elapsed())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Compile and run a C file with SeeC's tutorial limits.")
    parser.add_argument("source", type=Path)
    parser.add_argument("--stdin", default="", help=r'Input for the program, e.g. "5\n"')
    args = parser.parse_args()
    result = compile_and_run(args.source.read_text(encoding="utf-8"), args.stdin.encode().decode("unicode_escape"))
    print(json.dumps(result.to_dict(), indent=2))
    sys.exit(0 if result.ok else 1)
