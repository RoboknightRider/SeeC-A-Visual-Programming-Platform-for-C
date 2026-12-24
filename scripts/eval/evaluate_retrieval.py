#!/usr/bin/env python3
"""
Evaluation of the AI tutor's retrieval (contribution C2: level-aware retrieval).

    python scripts/eval/evaluate_retrieval.py        (or: npm run eval:retrieval)

Each test question is labelled with the level (node) whose course text answers it. A retrieved
chunk is relevant when it belongs to that node. Three question sets:

  paraphrased  hand-written beginner questions that avoid the node's name and the course's
               wording (2 per level), asked while the learner is on that level
  vague        questions that only make sense with the level as context ("what do I connect
               next?"), asked on every level
  off-level    the paraphrased questions asked while the learner is on a DIFFERENT level
               (the next one), to measure what the level bias costs when the question is
               about something else

Methods: keyword search without the level bias, with it, and with it plus an "open slot" (the
last result is the best match from any other level; SeeC's default), and the same for vector
search if ChromaDB and its embedding model are installed.
Metrics: Precision@k, Recall@k, Hit@k (success@k), MRR and nDCG@k for k = 1, 2, 4.
Results go to eval/results/retrieval.json.
"""
from __future__ import annotations

import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "rag"))
import rag_pipeline  # noqa: E402

PARAPHRASED: dict[str, list[str]] = {
    "start_node": ["where does my program begin running", "what is the entry point every C program needs"],
    "printf_node": ["how do I show text on the screen", "how can I display the value of a number to the user"],
    "include_node": ["why do I need stdio.h at the top of the file", "how do I bring in a library header"],
    "comment_node": ["how do I write a note in the code that the compiler ignores", "how can I explain my code to other people inside the file"],
    "variable_node": ["how do I store a number so I can use it later", "how do I declare something that holds a value like age"],
    "assignment_node": ["how do I give an existing variable a new value", "how do I update what is stored in x"],
    "arithmetic_node": ["how do I add two numbers together", "how do I multiply and divide values"],
    "scanf_node": ["how do I read a number the user types on the keyboard", "how can my program get input from the user"],
    "define_node": ["how do I make a named constant like PI", "how do I create a macro that never changes"],
    "if_node": ["how do I run code only when a condition is true", "how does my program make a decision"],
    "else_node": ["what runs when the condition is false", "how do I handle the otherwise case"],
    "else_if_node": ["how do I check a second condition when the first one fails", "how do I test several conditions one after another"],
    "switch_node": ["how do I choose between many fixed options for one value", "how do I pick code to run based on a menu number"],
    "case_node": ["how do I handle one specific value in a menu choice", "what label matches a single value inside the selection"],
    "while_node": ["how do I repeat something as long as a condition holds", "how do I keep looping until the user is done"],
    "do_while_node": ["how do I run the body at least once before checking", "a loop that checks its condition at the end"],
    "for_loop_node": ["how do I repeat something exactly 10 times with a counter", "how do I count from 1 to 5"],
    "break_node": ["how do I stop a loop early", "how do I jump out of the loop immediately"],
    "continue_node": ["how do I skip the rest of this loop round and go to the next one", "how do I skip even numbers inside a loop"],
    "literal_node": ["how do I write a fixed number or text value directly", "how do I use a constant value like 42 or a character"],
    "array_node": ["how do I store many values of the same type in a list", "how do I keep five scores in one variable with an index"],
    "array_access_node": ["how do I change just the third score", "how do I look at one item using its position"],
    "array_input_node": ["how do I let the user type in five marks and keep them all", "how do I fill a list from the keyboard with a loop"],
    "array_2d_node": ["how do I store a table with rows and columns", "how do I use two positions to reach a cell in a grid"],
    "struct_node": ["how do I group different kinds of data about one student", "how do I design my own data type with several fields"],
    "struct_var_node": ["how do I create one student from the type I designed", "how do I set the age of one particular record"],
    "function_def_node": ["how do I write my own reusable block of code with a name", "how do I create a function that takes parameters"],
    "function_call_node": ["how do I use a function I wrote", "how do I run a function and pass it arguments"],
    "return_node": ["how does a function send a value back", "how do I give back the result of a function"],
    "globals_node": ["how do I make a variable every function can use", "where do I declare something outside main"],
    "malloc_node": ["how do I ask for memory while the program runs", "how do I allocate space on the heap for an array"],
    "free_node": ["how do I give memory back when I am finished", "how do I avoid a memory leak"],
    "realloc_node": ["how do I make an allocated block bigger", "how do I resize memory I already allocated"],
}

VAGUE = [
    "what should I connect next",
    "why is my output wrong",
    "I am stuck, what do I do now",
    "what is this node for",
]

KS = (1, 2, 4)


def evaluate(retrieve, questions, chunk_count):
    """Mean metrics over `questions` = [(query, level, gold)]."""
    totals = {f"{m}@{k}": 0.0 for k in KS for m in ("P", "R", "Hit", "nDCG")}
    totals["MRR"] = 0.0
    times = []
    for query, level, gold in questions:
        # One request per k, as the tutor makes it (an open slot sits at position k, not after it).
        t0 = time.perf_counter()
        hits = retrieve(query, level, max(KS))
        times.append((time.perf_counter() - t0) * 1000)
        rel = [h.node_id == gold for h in hits]
        n_rel = chunk_count[gold]
        for k in KS:
            top = [h.node_id == gold for h in retrieve(query, level, k)][:k]
            totals[f"P@{k}"] += sum(top) / k
            totals[f"R@{k}"] += sum(top) / n_rel
            totals[f"Hit@{k}"] += 1.0 if any(top) else 0.0
            dcg = sum(1 / math.log2(i + 2) for i, r in enumerate(top) if r)
            idcg = sum(1 / math.log2(i + 2) for i in range(min(k, n_rel)))
            totals[f"nDCG@{k}"] += dcg / idcg
        first = next((i for i, r in enumerate(rel) if r), None)
        totals["MRR"] += 1 / (first + 1) if first is not None else 0.0
    n = len(questions)
    out = {k: v / n for k, v in totals.items()}
    out["questions"] = n
    times.sort()
    out["median_ms"] = times[n // 2]
    return out


def main() -> int:
    registry = json.loads((ROOT / "rag" / "node_registry.json").read_text(encoding="utf-8"))
    order = [n["id"] for n in sorted(registry["nodes"], key=lambda n: n["levelIndex"])]
    missing = set(order) - set(PARAPHRASED)
    if missing:
        print(f"no questions for: {sorted(missing)}", file=sys.stderr)
        return 1

    sets = {
        "paraphrased": [(q, node, node) for node in order for q in PARAPHRASED[node]],
        "vague": [(q, node, node) for node in order for q in VAGUE],
        "off-level": [(q, order[(i + 1) % len(order)], node) for i, node in enumerate(order) for q in PARAPHRASED[node]],
    }

    keyword = rag_pipeline.Retriever(use_vectors=False)
    keyword.refresh()
    chunks = list(keyword._chunks.values())
    chunk_count = {node: sum(c.node_id == node for c in chunks) for node in order}

    methods = {
        "keyword, no level bias": lambda q, lvl, k: keyword.retrieve(q, None, k),
        "keyword + level bias": lambda q, lvl, k: keyword.retrieve(q, lvl, k, open_slot=False),
        "keyword + bias + open slot (SeeC)": lambda q, lvl, k: keyword.retrieve(q, lvl, k),
    }
    vector_note = None
    try:
        vector = rag_pipeline.Retriever(use_vectors=True)
        vector.refresh(wait=True)
        if vector.mode == "vector":
            methods["vector, no level bias"] = lambda q, lvl, k: vector.retrieve(q, None, k)
            methods["vector + level bias"] = lambda q, lvl, k: vector.retrieve(q, lvl, k, open_slot=False)
            methods["vector + bias + open slot"] = lambda q, lvl, k: vector.retrieve(q, lvl, k)
        else:
            vector_note = vector.status
    except Exception as exc:  # chromadb not installed
        vector_note = f"vector search unavailable: {exc}"

    results = {name: {s: evaluate(fn, qs, chunk_count) for s, qs in sets.items()} for name, fn in methods.items()}
    out = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "chunks": len(chunks), "levels": len(order),
        "questions": {s: len(qs) for s, qs in sets.items()},
        "vectorSearch": vector_note or "evaluated",
        "results": results,
    }
    (ROOT / "eval" / "results").mkdir(parents=True, exist_ok=True)
    (ROOT / "eval" / "results" / "retrieval.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

    print(f"{len(chunks)} chunks over {len(order)} levels; questions: {out['questions']}")
    if vector_note:
        print(f"vector search not evaluated ({vector_note})")
    for s in sets:
        print(f"\n{s} questions")
        print(f"  {'method':36} {'P@1':>6} {'P@2':>6} {'Hit@2':>6} {'Hit@4':>6} {'R@4':>6} {'MRR':>6} {'nDCG@4':>7} {'ms':>5}")
        for name, r in results.items():
            m = r[s]
            print(f"  {name:36} {m['P@1']:6.3f} {m['P@2']:6.3f} {m['Hit@2']:6.3f} {m['Hit@4']:6.3f} {m['R@4']:6.3f} {m['MRR']:6.3f} {m['nDCG@4']:7.3f} {m['median_ms']:5.2f}")
    print("\nSaved eval/results/retrieval.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
