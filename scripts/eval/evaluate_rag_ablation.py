#!/usr/bin/env python3
"""
RAG ablation of the AI tutor: the same questions answered WITH the retrieved lessons in the prompt
and WITHOUT them, by the local model (Local Offline Mode) and the online model (Online mode).

    python scripts/eval/evaluate_rag_ablation.py [--backends local,online] [--limit N]

Needs llama-server on SEEC_LLM_URL (npm run dev starts it) for `local`, and GEMINI_API_KEY for
`online`. Questions: eval/datasets/tutor_qa.json. Both conditions use the tutor's own chat prompt
(rag_server.CHAT_SYSTEM_PROMPT); the only difference is the "Reference material" block that
retrieval adds. No level context and no web search, so retrieval is the one thing that changes.

Scoring is automatic and blind to the condition: an answer covers a rubric idea when any of its
regexes matches; it is CORRECT when it covers every idea and contains no listed misconception.
Answers are saved as they come (eval/results/rag_ablation.json), so a stopped run resumes.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "rag"))
import llm  # noqa: E402
import rag_server as rs  # noqa: E402  (builds the retriever and the model backends)

DATASET = ROOT / "eval" / "datasets" / "tutor_qa.json"
OUT = ROOT / "eval" / "results" / "rag_ablation.json"
CONDITIONS = ("rag", "norag")
MAX_TOKENS = {"local": rs.CHAT_MAX_TOKENS_LOCAL, "online": rs.CHAT_MAX_TOKENS}
ONLINE_GAP_S = 7.0  # stays under the free tier's requests-per-minute limit


def related_levels(level_id: str) -> set[str]:
    """The gold lesson, plus a lesson taught inside it or that it is taught in (Case in Switch)."""
    levels = rs.levels()
    out = {level_id}
    for lid, lvl in levels.items():
        if lvl.get("taughtIn") == level_id or levels.get(level_id, {}).get("taughtIn") == lid:
            out.add(lid)
    return out


def build_messages(question: str, chunks, with_rag: bool) -> list[dict[str, str]]:
    system = rs.CHAT_SYSTEM_PROMPT
    if with_rag:
        reference = rs.Retriever.build_context(chunks, rs.RAG_CHUNKS * rs.RAG_CHUNK_CHARS, per_chunk=rs.RAG_CHUNK_CHARS)
        system += "\n\nReference material:\n" + reference
    return [{"role": "system", "content": system}, {"role": "user", "content": question}]


def ask(backend: str, messages: list[dict[str, str]]) -> str:
    tokens = MAX_TOKENS[backend]
    if backend == "local":
        return rs.tutor.server.chat(llm.fit_to_context(messages, tokens), tokens, math.inf)
    for attempt in range(4):
        rs.tutor.cloud._cooldown_until = 0.0  # this script paces itself
        try:
            return rs.tutor.cloud.chat(messages, tokens, time.monotonic() + 90)
        except rs.LLMUnavailable as exc:
            if attempt == 3:
                raise
            wait = 65 if "429" in str(exc) else 10
            print(f"    online failed ({exc}); retrying in {wait} s", flush=True)
            time.sleep(wait)
    raise AssertionError("unreachable")


def score(item: dict, answer: str) -> dict:
    covered = [any(re.search(rx, answer, re.I) for rx in group) for group in item["must"]]
    wrong = [rx for rx in item["wrong"] if re.search(rx, answer, re.I)]
    return {"coverage": sum(covered) / len(covered), "covered": covered, "misconceptions": wrong,
            "correct": all(covered) and not wrong}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--backends", default="local,online")
    parser.add_argument("--limit", type=int, default=0, help="only the first N questions (a smoke test)")
    args = parser.parse_args()
    backends = [b.strip() for b in args.backends.split(",") if b.strip()]

    items = json.loads(DATASET.read_text(encoding="utf-8"))["items"]
    if args.limit:
        items = items[: args.limit]
    results = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"runs": {}}
    runs: dict = results["runs"]

    rs.retriever.refresh(wait=True)
    retrieval = {}
    for item in items:
        chunks = rs.retriever.retrieve(item["question"], None, k=rs.RAG_CHUNKS)
        gold = related_levels(item["level"])
        ranks = [i + 1 for i, c in enumerate(chunks) if c.node_id in gold]
        retrieval[item["id"]] = {"retrieved": [f"{c.node_id} / {c.section}" for c in chunks],
                                 "hit": bool(ranks), "rank": ranks[0] if ranks else None, "_chunks": chunks}

    # Every (question, condition) pair once per backend, in a shuffled order, so drift in the
    # machine's speed or the online service never lines up with one condition.
    jobs = [(b, item, cond) for b in backends for item in items for cond in CONDITIONS]
    random.Random(7).shuffle(jobs)
    for n, (backend, item, cond) in enumerate(jobs, 1):
        key = f"{backend}|{item['id']}|{cond}"
        if key in runs and runs[key].get("answer"):
            continue
        messages = build_messages(item["question"], retrieval[item["id"]]["_chunks"], cond == "rag")
        print(f"[{n}/{len(jobs)}] {key}", flush=True)
        started = time.perf_counter()
        try:
            answer, error = ask(backend, messages), None
        except rs.LLMUnavailable as exc:
            answer, error = "", str(exc)
        seconds = round(time.perf_counter() - started, 2)
        runs[key] = {"backend": backend, "id": item["id"], "condition": cond, "category": item["category"],
                     "difficulty": item["difficulty"], "seconds": seconds, "prompt_chars": sum(len(m["content"]) for m in messages),
                     "answer": answer, "error": error, **score(item, answer)}
        print(f"    {seconds:.1f} s, coverage {runs[key]['coverage']:.2f}{' (error: ' + error + ')' if error else ''}", flush=True)
        results.update(updated=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                       retrieval={**results.get("retrieval", {}), **{k: {kk: vv for kk, vv in v.items() if kk != "_chunks"} for k, v in retrieval.items()}},
                       local_model=llm.MODEL_PATH.name, online_model=llm.CLOUD_MODEL,
                       rag_chunks=rs.RAG_CHUNKS, rag_chunk_chars=rs.RAG_CHUNK_CHARS)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")
        if backend == "online":
            time.sleep(ONLINE_GAP_S)
    print(f"Saved {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
