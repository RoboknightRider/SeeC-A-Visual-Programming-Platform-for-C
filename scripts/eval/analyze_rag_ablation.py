#!/usr/bin/env python3
"""
Summarises eval/results/rag_ablation.json (from evaluate_rag_ablation.py): correct rate and mean
coverage per backend x condition, split by category and difficulty, with paired statistics
(exact McNemar on correct, exact sign test on coverage, paired bootstrap 95% CI over questions).
Writes eval/results/rag_ablation_summary.json and prints a readable table.
"""
from __future__ import annotations

import json
import math
import random
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "eval" / "results" / "rag_ablation.json"
OUT = ROOT / "eval" / "results" / "rag_ablation_summary.json"


def binom_two_sided(k: int, n: int) -> float:
    """Exact two-sided p for k successes in n fair coin flips."""
    if n == 0:
        return 1.0
    tail = sum(math.comb(n, i) for i in range(0, min(k, n - k) + 1)) / 2 ** n
    return min(1.0, 2 * tail)


def bootstrap_ci(diffs: list[float], reps: int = 10_000, seed: int = 1) -> tuple[float, float]:
    rng = random.Random(seed)
    n = len(diffs)
    means = sorted(sum(rng.choice(diffs) for _ in range(n)) / n for _ in range(reps))
    return means[int(0.025 * reps)], means[int(0.975 * reps) - 1]


def compare(pairs: list[tuple[dict, dict]]) -> dict:
    """pairs = (rag run, norag run) for the same question."""
    n = len(pairs)
    rag_ok = sum(r["correct"] for r, _ in pairs)
    nor_ok = sum(b["correct"] for _, b in pairs)
    only_rag = sum(r["correct"] and not b["correct"] for r, b in pairs)
    only_nor = sum(b["correct"] and not r["correct"] for r, b in pairs)
    cov_diff = [r["coverage"] - b["coverage"] for r, b in pairs]
    up, down = sum(d > 0 for d in cov_diff), sum(d < 0 for d in cov_diff)
    ok_diff = [int(r["correct"]) - int(b["correct"]) for r, b in pairs]
    return {
        "n": n,
        "rag_correct": rag_ok, "norag_correct": nor_ok,
        "rag_correct_rate": rag_ok / n, "norag_correct_rate": nor_ok / n,
        "correct_diff_ci95": bootstrap_ci(ok_diff),
        "only_rag_correct": only_rag, "only_norag_correct": only_nor,
        "mcnemar_p": binom_two_sided(only_rag, only_rag + only_nor),
        "rag_coverage": statistics.mean(r["coverage"] for r, _ in pairs),
        "norag_coverage": statistics.mean(b["coverage"] for _, b in pairs),
        "coverage_diff_ci95": bootstrap_ci(cov_diff),
        "coverage_better": up, "coverage_worse": down, "coverage_tied": n - up - down,
        "sign_test_p": binom_two_sided(up, up + down),
        "rag_misconceptions": sum(bool(r["misconceptions"]) for r, _ in pairs),
        "norag_misconceptions": sum(bool(b["misconceptions"]) for _, b in pairs),
        "rag_seconds_median": statistics.median(r["seconds"] for r, _ in pairs),
        "norag_seconds_median": statistics.median(b["seconds"] for _, b in pairs),
        "rag_answer_chars_median": statistics.median(len(r["answer"]) for r, _ in pairs),
        "norag_answer_chars_median": statistics.median(len(b["answer"]) for _, b in pairs),
        "rag_prompt_chars_mean": statistics.mean(r["prompt_chars"] for r, _ in pairs),
        "norag_prompt_chars_mean": statistics.mean(b["prompt_chars"] for _, b in pairs),
    }


def main() -> None:
    data = json.loads(SRC.read_text(encoding="utf-8"))
    runs, retrieval = data["runs"], data["retrieval"]
    backends = sorted({v["backend"] for v in runs.values()})
    summary: dict = {"retrieval": {}, "backends": {}}

    hits = [v["hit"] for v in retrieval.values()]
    summary["retrieval"]["hit_at_2"] = sum(hits) / len(hits)
    summary["retrieval"]["by_category"] = {}
    meta = {v["id"]: (v["category"], v["difficulty"]) for v in runs.values()}
    for cat in ("concept", "seec", "debug", "code"):
        h = [retrieval[i]["hit"] for i, (c, _) in meta.items() if c == cat]
        summary["retrieval"]["by_category"][cat] = sum(h) / len(h) if h else None

    for b in backends:
        ids = sorted({v["id"] for v in runs.values() if v["backend"] == b})
        pairs_by_id = {i: (runs[f"{b}|{i}|rag"], runs[f"{b}|{i}|norag"]) for i in ids
                       if f"{b}|{i}|rag" in runs and f"{b}|{i}|norag" in runs
                       and not runs[f"{b}|{i}|rag"]["error"] and not runs[f"{b}|{i}|norag"]["error"]}
        groups = {"all": list(pairs_by_id)}
        for cat in ("concept", "seec", "debug", "code"):
            groups[cat] = [i for i in pairs_by_id if meta[i][0] == cat]
        for diff in ("simple", "complex"):
            groups[diff] = [i for i in pairs_by_id if meta[i][1] == diff]
        groups["retrieval_hit"] = [i for i in pairs_by_id if retrieval[i]["hit"]]
        groups["retrieval_miss"] = [i for i in pairs_by_id if not retrieval[i]["hit"]]
        summary["backends"][b] = {g: compare([pairs_by_id[i] for i in members]) for g, members in groups.items() if members}
        summary["backends"][b]["per_question"] = {
            i: {"rag": [round(r["coverage"], 2), r["correct"]], "norag": [round(n["coverage"], 2), n["correct"]]}
            for i, (r, n) in pairs_by_id.items()}

    OUT.write_text(json.dumps(summary, indent=1), encoding="utf-8")
    print(f"retrieval hit@2 {summary['retrieval']['hit_at_2']:.2f}  by category {summary['retrieval']['by_category']}")
    for b, groups in summary["backends"].items():
        print(f"\n== {b}")
        print(f"{'group':16}{'n':>4}{'RAG ok':>8}{'noRAG ok':>10}{'McN p':>8}{'RAG cov':>9}{'noRAG cov':>10}{'+/-/=':>10}{'sign p':>8}{'t RAG':>7}{'t no':>7}")
        for g, s in groups.items():
            if g == "per_question":
                continue
            print(f"{g:16}{s['n']:>4}{s['rag_correct_rate']:>8.0%}{s['norag_correct_rate']:>10.0%}{s['mcnemar_p']:>8.3f}"
                  f"{s['rag_coverage']:>9.2f}{s['norag_coverage']:>10.2f}"
                  f"{str(s['coverage_better'])+'/'+str(s['coverage_worse'])+'/'+str(s['coverage_tied']):>10}{s['sign_test_p']:>8.3f}"
                  f"{s['rag_seconds_median']:>7.1f}{s['norag_seconds_median']:>7.1f}")
    print(f"\nSaved {OUT}")


if __name__ == "__main__":
    main()
