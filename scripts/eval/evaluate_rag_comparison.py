#!/usr/bin/env python3
"""
Today's tutor WITH and WITHOUT RAG, on the same questions (the newer version of evaluate_rag_ablation.py,
which measured plain lesson look-up before the guide cards existed).

    python scripts/eval/evaluate_rag_comparison.py --backend local|online     (stopped runs resume)
    python scripts/eval/evaluate_rag_comparison.py --report

Two sets of questions:
  tutor_qa.json        40 questions, marked by keyword rubric (as in evaluate_rag_ablation.py)
  tutor_programs.json  "Write a C program that ...", marked by compiling and running the answer:
                       correct = a complete program that prints what was asked (the report also
                       gives a kinder count that accepts code without main)
Two answers to each, from the tutor's own prompt; the only difference is what the look-up adds:
  rag     guide cards, else lessons, as rag_server.find_knowledge() finds them (web look-up off)
  norag   no reference material
The report adds a third, "tutor": rag, but with a guide card shown directly when one fits, as the app does.
The model's first answer is marked: no correction by the compile check, which would help both sides.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyze_rag_ablation import binom_two_sided, bootstrap_ci  # noqa: E402
from evaluate_rag_ablation import ONLINE_GAP_S, ROOT, score, rs  # noqa: E402
import answer_check  # noqa: E402
import compiler  # noqa: E402
import llm  # noqa: E402

DATA, RESULTS = ROOT / "eval" / "datasets", ROOT / "eval" / "results"
SETTINGS = {"webLookup": False}


def load_items() -> list[dict]:
    qa = json.loads((DATA / "tutor_qa.json").read_text(encoding="utf-8"))["items"]
    programs = json.loads((DATA / "tutor_programs.json").read_text(encoding="utf-8"))["items"]
    return [*({**i, "set": "qa"} for i in qa), *({**i, "set": "program"} for i in programs)]


def mark(item: dict, answer: str) -> dict:
    if item["set"] == "qa":
        return score(item, answer)
    code = next((b[1] for b in answer_check.BLOCK_RE.finditer(answer_check.tidy(answer)) if answer_check.MAIN_RE.search(b[1])), None)
    if code is None:
        return {"correct": False, "why": "no complete program", "output": None}
    run = compiler.compile_and_run(code, run_timeout=5)
    printed = " ".join(run.stdout.split())
    ok = run.stage == "done" and all(re.search(p, printed, re.I) for p in item["prints"]) \
        and not any(re.search(p, printed, re.I) for p in item.get("not", []))
    return {"correct": ok, "why": "" if ok else "prints something else" if run.stage == "done" else f"stopped at: {run.stage}",
            "output": run.stdout[:400]}


def works_in_main(item: dict, run: dict) -> bool:
    """The kinder marking: an answer without a whole program also counts when its code does what was
    asked once it is put inside main."""
    if run["correct"] or run.get("why") != "no complete program":
        return run["correct"]
    blocks = [b[1] for b in answer_check.BLOCK_RE.finditer(answer_check.tidy(run["answer"]))]
    for body in ["\n".join(blocks), *reversed(blocks)]:
        body = re.sub(r"#\s*include.*", "", body)
        code = f"#include <stdio.h>\n#include <string.h>\nint main(void) {{\n{body}\nreturn 0;\n}}"
        if mark(item, f"```c\n{code}\n```")["correct"]:
            return True
    return False


def prompt(question: str, online: bool, with_rag: bool) -> list[dict[str, str]]:
    req = rs.ChatRequest(messages=[{"role": "user", "content": question}], tutorMode="auto" if online else "local", settings=SETTINGS)
    matches = rs.guides.find(question, k=rs.GUIDE_ONLINE if online else 2)
    found = rs.find_knowledge(req, question, matches, online) if with_rag else rs.Knowledge()
    messages = rs.chat_messages(req, None, question, found, online)
    if not with_rag:  # not even an empty heading
        messages[0]["content"] = messages[0]["content"].replace("\n\nReference material:\n", "")
    return messages


def ask(online: bool, messages: list[dict[str, str]]) -> str:
    if not online:
        n = rs.CHAT_MAX_TOKENS_LOCAL
        return rs.tutor.server.chat(llm.fit_to_context(messages, n), n, math.inf, stop_at=answer_check.stop_at)
    for attempt in range(4):
        rs.tutor.cloud._cooldown_until = 0.0  # this script paces itself
        try:
            return rs.tutor.cloud.chat(messages, rs.CHAT_MAX_TOKENS, time.monotonic() + 90)
        except rs.LLMUnavailable as exc:
            if attempt == 3:
                raise
            print(f"    online failed ({exc}); trying again", flush=True)
            time.sleep(65 if "429" in str(exc) else 10)
    raise AssertionError("unreachable")


def collect(backend: str) -> None:
    out, online = RESULTS / f"rag_comparison_{backend}.json", backend == "online"
    runs = json.loads(out.read_text(encoding="utf-8"))["runs"] if out.exists() else {}
    rs.retriever.refresh(wait=True)
    jobs = [(item, cond) for item in load_items() for cond in ("rag", "norag")]
    random.Random(11).shuffle(jobs)  # a slow spell never lines up with one condition
    for n, (item, cond) in enumerate(jobs, 1):
        key = f"{item['id']}|{cond}"
        if key in runs:
            continue
        messages = prompt(item["question"], online, cond == "rag")
        started = time.perf_counter()
        try:
            answer = ask(online, messages)
        except rs.LLMUnavailable as exc:
            print(f"[{n}/{len(jobs)}] {key} skipped: {exc}", flush=True)
            continue
        runs[key] = {"id": item["id"], "set": item["set"], "condition": cond, "seconds": round(time.perf_counter() - started, 2),
                     "prompt_chars": sum(len(m["content"]) for m in messages), "answer": answer, **mark(item, answer)}
        print(f"[{n}/{len(jobs)}] {key} {runs[key]['seconds']} s {'right' if runs[key]['correct'] else 'wrong'}", flush=True)
        out.write_text(json.dumps({"model": llm.CLOUD_MODEL if online else llm.MODEL_PATH.name, "runs": runs},
                                  indent=1, ensure_ascii=False), encoding="utf-8")
        if online:
            time.sleep(ONLINE_GAP_S)


def compare(pairs: list[tuple[dict, dict]]) -> dict:
    a, b = [int(x["correct"]) for x, _ in pairs], [int(y["correct"]) for _, y in pairs]
    only_a, only_b = sum(x > y for x, y in zip(a, b)), sum(y > x for x, y in zip(a, b))
    return {"n": len(pairs), "with": sum(a), "without": sum(b), "only_with": only_a, "only_without": only_b,
            "mcnemar_p": round(binom_two_sided(only_a, only_a + only_b), 4),
            "diff_ci95": [round(v, 3) for v in bootstrap_ci([x - y for x, y in zip(a, b)])],
            "seconds_with": round(statistics.median(x["seconds"] for x, _ in pairs), 1),
            "seconds_without": round(statistics.median(y["seconds"] for _, y in pairs), 1)}


def report() -> None:
    items = load_items()
    summary = {}
    for backend in ("local", "online"):
        path = RESULTS / f"rag_comparison_{backend}.json"
        if not path.exists():
            continue
        runs = json.loads(path.read_text(encoding="utf-8"))["runs"]
        done = [i for i in items if f"{i['id']}|rag" in runs and f"{i['id']}|norag" in runs]
        rag = {i["id"]: runs[f"{i['id']}|rag"] for i in done}
        base = {i["id"]: runs[f"{i['id']}|norag"] for i in done}
        tutor = dict(rag)
        if backend == "local":  # online the app never answers with a card alone
            for i in done:
                if card := rs.guides.direct_answer(i["question"], rs.guides.find(i["question"], k=2)):
                    tutor[i["id"]] = {"card": card.id, "seconds": 0.0, **mark(i, card.answer)}
        groups = {"all": done, "qa": [i for i in done if i["set"] == "qa"], "program": [i for i in done if i["set"] == "program"],
                  "program_new": [i for i in done if i["set"] == "program" and not i.get("tuned")]}
        for cat in ("concept", "seec", "debug", "code"):
            groups[cat] = [i for i in done if i.get("category") == cat]
        summary[backend] = {name: {"rag": compare([(rag[i["id"]], base[i["id"]]) for i in group]),
                                   "tutor": compare([(tutor[i["id"]], base[i["id"]]) for i in group])}
                            for name, group in groups.items() if group}
        kinder = [({**rag[i["id"]], "correct": works_in_main(i, rag[i["id"]])}, {**base[i["id"]], "correct": works_in_main(i, base[i["id"]])})
                  if i["set"] == "program" else (rag[i["id"]], base[i["id"]]) for i in done]
        summary[backend]["snippets_accepted"] = {
            "all": compare(kinder), "program": compare([k for i, k in zip(done, kinder) if i["set"] == "program"])}
        summary[backend]["cards_shown"] = [v["card"] for v in tutor.values() if "card" in v]
        summary[backend]["per_question"] = {i["id"]: [rag[i["id"]]["correct"], base[i["id"]]["correct"], tutor[i["id"]]["correct"]] for i in done}
        print(f"\n== {backend}: {len(done)} questions, {len(summary[backend]['cards_shown'])} answered by a card in the app")
        for name in groups:
            if name in summary[backend]:
                r, t = summary[backend][name]["rag"], summary[backend][name]["tutor"]
                print(f"{name:12} n={r['n']:3} without {r['without']:3}  RAG {r['with']:3} (p={r['mcnemar_p']}, CI {r['diff_ci95']})  "
                      f"tutor {t['with']:3} (p={t['mcnemar_p']}, CI {t['diff_ci95']})  s: {r['seconds_without']} / {r['seconds_with']} / {t['seconds_with']}")
        for name, c in summary[backend]["snippets_accepted"].items():
            print(f"snippets accepted, {name}: without {c['without']}, RAG {c['with']} of {c['n']} (p={c['mcnemar_p']}, CI {c['diff_ci95']})")
    (RESULTS / "rag_comparison_summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend", choices=["local", "online"])
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()
    if args.backend:
        collect(args.backend)
    if args.report or not args.backend:
        report()
