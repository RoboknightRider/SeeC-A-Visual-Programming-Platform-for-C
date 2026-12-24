#!/usr/bin/env python3
"""
answer_check.py: checks the C code in an answer the local AI model wrote, before the learner relies on it.
One check takes a second or two, after the answer is already on screen.

  full program (has main)   compiled, and run when it needs no input and touches no files, with the
                            limits of compiler.py. The learner sees what it really prints, not the
                            model's guess.
  shorter snippet           can't be compiled on its own, so it is only searched for C++ and for
                            node names used as if they were C ("Assign(x, 5);").

When something is wrong the model gets one try at correcting it, and the correction must pass the
same check. If it doesn't, the answer stays with a warning. Not checked: guide cards (compiled when
they were built) and Online mode (quick answers that are right more often).
Compiling can't tell whether a program does what was asked; showing its real output helps with that.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Callable, Iterable

import compiler

BLOCK_RE = re.compile(r"```[ \t]*(?:c|C)?[ \t]*\n(.*?)```", re.S)
MAIN_RE = re.compile(r"\bmain\s*\(")
INPUT_RE = re.compile(r"\b(?:scanf|getchar|fgets|gets|getc|fgetc|getline|argv)\b")
FILES_RE = re.compile(r"\b(?:fopen|freopen|tmpfile|FILE)\b")
OUTPUT_RE = re.compile(r"\n[\s#*_]*(?:(?:expected|sample|example|program)\s+)?output[ \t*_]*(?::|\n)", re.I)
CPP_RE = re.compile(r"\bstd::\w+|\bcout\b|\bcin\b|#\s*include\s*<iostream>|\busing\s+namespace\b|\b[A-Za-z_]\w*::\w+")
RUN_TIMEOUT_S = 3
SHOWN_LINES = 6

Status = str  # "ok" | "fixed" | "failed"


@dataclass
class Check:
    problem: str = ""         # for the learner, in plain words; '' when nothing is wrong
    detail: str = ""          # for the model: the compiler's own message
    output: str | None = None # what the program printed, if it was run
    compiled: bool = False


def _can_run(code: str) -> bool:
    return bool(MAIN_RE.search(code)) and not INPUT_RE.search(code) and not FILES_RE.search(code)


def tidy(text: str) -> str:
    """Closes a code block the token limit cut open, and drops a repeated language name inside one."""
    text = re.sub(r"(```[cC][ \t]*\n)[cC][ \t]*\n", r"\1", text)
    return text if text.count("```") % 2 == 0 else text.rstrip() + "\n```"


def stop_at(text: str) -> int | None:
    """Where the local model can stop writing: at the "Output" section after a program that will be
    run anyway. Copying out a long output is slow, and the real one is shown instead."""
    end = 0
    for block in BLOCK_RE.finditer(text):
        if _can_run(block[1]):
            end = block.end()
    found = OUTPUT_RE.search(text, end) if end else None
    return found.start() if found else None


def check_code(code: str, node_names: Iterable[str] = ()) -> Check:
    cpp = CPP_RE.search(re.sub(r'"(?:\\.|[^"\\])*"|//[^\n]*', "", code))
    if not MAIN_RE.search(code):
        if cpp:
            return Check(f"`{cpp[0]}` is C++, not C", f"{cpp[0]} is C++, not C")
        names = "|".join(re.escape(n) for n in [*node_names, "Set"] if n.isalpha())
        node = re.search(rf"^[ \t]*({names})\b[ \t]*[(\w]", code, re.M)
        if node:
            return Check(f"`{node[1]}` is a SeeC node, not a C command", f"{node[1]} is a node name, not C code")
        return Check()
    return _check_program(code)


@lru_cache(maxsize=64)  # the same program again costs nothing
def _check_program(code: str) -> Check:
    cpp = CPP_RE.search(re.sub(r'"(?:\\.|[^"\\])*"|//[^\n]*', "", code))
    run = compiler.compile_and_run(code, run_timeout=RUN_TIMEOUT_S, run=_can_run(code))
    if run.stage == "compile" and run.exit_code is not None:
        errors = [line for line in run.compile_output.splitlines() if "error:" in line or "undefined reference" in line]
        problem = f"`{cpp[0]}` is C++, not C" if cpp else (run.explanations or [run.message])[0]
        return Check(problem, "\n".join(errors[:2])[:300] or run.message)
    if run.stage in ("timeout", "output-limit"):
        return Check("it compiles, but it never stops", "it compiles but never stops running")
    if run.stage == "run" and run.exit_code is not None and not 0 <= run.exit_code < 256:
        return Check("it compiles, but it crashes when it runs", "it compiles but crashes: " + run.message)
    return Check(output=run.stdout if _can_run(code) and run.stage in ("done", "run") else None,
                 compiled=run.stage in ("done", "run"))


def _shown_output(output: str) -> str:
    lines = [line[:160] for line in output.replace("```", "'''").rstrip().splitlines()]
    if len(lines) > SHOWN_LINES:
        lines = [*lines[:3], "...", *lines[-2:]]
    return "\n\nIt prints:\n```text\n" + "\n".join(lines) + "\n```" if lines else ""


def finish(text: str, ask_model: Callable[[str], str | None], on_stage: Callable[[str], None] = lambda _s: None,
           node_names: Iterable[str] = ()) -> tuple[str, Status | None, str]:
    """Returns (answer, status, note). `ask_model(request)` returns the model's reply, or None when it
    can't answer. Status is None when the answer has no code that could be checked."""
    text = tidy(text)
    blocks = list(BLOCK_RE.finditer(text))[:3]
    if not blocks:
        cpp = CPP_RE.search(text)
        return (text, "failed", f"`{cpp[0]}` is C++, not C") if cpp and "C++" not in text else (text, None, "")
    if any(MAIN_RE.search(b[1]) for b in blocks):
        on_stage("checking")
    checks = [check_code(b[1], node_names) for b in blocks]
    codes = [b[1] for b in blocks]
    bad = [i for i, c in enumerate(checks) if c.problem]
    status: Status | None = "ok" if any(c.compiled for c in checks) else None
    note = ""
    if bad:
        first = bad[0]
        status, note = "failed", checks[first].problem
        on_stage("fixing")
        reply = ask_model(f"The C code in your answer has a mistake: {checks[first].detail}\nReply with only the corrected, "
                          "complete C program (with main) in one ```c block. Keep it short.")
        for block in BLOCK_RE.finditer(tidy(reply or "")):
            again = check_code(block[1], node_names) if MAIN_RE.search(block[1]) else Check(problem="no program")
            if again.compiled and not again.problem:
                codes[first], checks[first] = block[1], again
                if len(bad) == 1:
                    status = "fixed"
                else:
                    note = checks[bad[1]].problem
                break
    # Put the pieces back together, last block first so the positions stay right.
    has_output = OUTPUT_RE.search(text, blocks[0].end()) is not None and status != "fixed"
    if status == "fixed" and (cut := OUTPUT_RE.search(text, blocks[-1].end())):
        text = text[:cut.start()]  # the output the model wrote belonged to the faulty program
    for block, code, check in reversed(list(zip(blocks, codes, checks))):
        shown = "" if has_output or check.output is None else _shown_output(check.output)
        text = text[:block.start()] + f"```c\n{code.strip()}\n```" + shown + text[block.end():]
    # C++ in the explanation itself. "In C++ you would write Color::Red" is fine.
    cpp = CPP_RE.search(BLOCK_RE.sub("", text))
    if cpp and "C++" not in text and status != "failed":
        status, note = "failed", f"`{cpp[0]}` is C++, not C"
    return text.strip(), status, note
