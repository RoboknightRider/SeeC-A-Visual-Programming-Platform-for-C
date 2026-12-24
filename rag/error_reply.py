"""
error_reply.py — answers "what's wrong with my program?" from the compiler's own message, without a model.
"""

from __future__ import annotations

import difflib
import re

import compiler

ERROR_QUESTION_RE = re.compile(r"\b(errors?|fix|wrong|mistakes?|problems?|compil\w+|fail\w*|broken|not working)\b"
                               r"|\b(?:doesn'?t|won'?t|does not|will not|can'?t) (?:work|run|start|compile)\b", re.I)
ERROR_REPLY_START = "Your program didn't compile, so it couldn't run."


def _semicolon_line(source: list[str], line: int, text: str) -> tuple[int, str]:
    """GCC may point at the line after a missing semicolon, where it noticed: take the last one not finished."""
    for n in range(min(line, len(source)), max(line - 4, 0), -1):
        if source[n - 1].strip() and not re.search(r"[;{}:,>]\s*$|^\s*(#|//)", source[n - 1]):
            return n, f"A semicolon (;) is missing at the end of line {n}."
    return line, text


def _with_suggestion(name: str, line: int, text: str, code: str) -> str:
    """Asks "did you mean ...?" when something with a similar name is declared in the program."""
    # Only names declared somewhere: a word right after a type (or a * or comma that follows one).
    declared = set(re.findall(r"\b(?:int|float|double|char|long|short|unsigned)\b[\s*]+(\w+)(?!\w|\s*\()", code)) - {name}
    close = difflib.get_close_matches(name, declared, n=1, cutoff=0.6)
    return f"'{name}' on line {line} was never declared. Did you mean '{close[0]}'?" if close else text


def compile_error_reply(question: str, code: str, errors_shown: str, earlier_answers: list[str]) -> str | None:
    """The answer to "what's wrong?" when the last run didn't compile and every error is one SeeC
    has plain words for: exact, instant, no model. None when the model should answer (another
    question, an unknown error, or the learner has seen this and asks again)."""
    if not ERROR_QUESTION_RE.search(question) or "error" not in errors_shown:
        return None
    if any(answer.startswith(ERROR_REPLY_START) for answer in earlier_answers):
        return None
    # The terminal marks error lines with "! ", and Debug Mode uses another file name.
    errors = compiler.diagnose(re.sub(r"^(?:! )?\w+\.c:", "program.c:", errors_shown.replace("\r", ""), flags=re.M))
    if not errors or not all(known for _line, _text, known in errors):
        return None
    source = code.split("\n")
    items = []
    for number, (line, text, _known) in enumerate(errors, 1):
        if text.startswith("A semicolon"):
            line, text = _semicolon_line(source, line, text)
        elif undeclared := re.match(r"'(\w+)' is used on line \d+ but never declared", text):
            text = _with_suggestion(undeclared[1], line, text, code)
        shown = source[line - 1].strip() if 0 < line <= len(source) else ""
        items.append(f"{number}. {text}" + (f"\n\n   Line {line}: `{shown}`" if shown and "`" not in shown else ""))
    advice = ("Fix the first one and press **Run** again: one mistake often causes the others."
              if len(items) > 1 else "Fix it on the node that writes this line, then press **Run** again.")
    return "\n\n".join([ERROR_REPLY_START, *items, advice])
