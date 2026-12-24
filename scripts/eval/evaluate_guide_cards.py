#!/usr/bin/env python3
"""
Tests the tutor's fast look-up (rag/guide_cards.py): no model, no network, about a second.

    python scripts/eval/evaluate_guide_cards.py [--set dev|test]     (npm run eval:guide-cards)

eval/datasets/guide_lookup.json has questions worded differently from the cards:
  match  the card(s) that answer the question. Measured: is it ranked first, is it in the top 2,
         does it match well enough to be given to the model,
         and was a card given as the finished answer (it must then be one of these).
  trap   no card is a full answer (a near miss, the learner's own bug, code, a follow-up, another
         topic). Giving one as the finished answer is an error.
The `dev` set may be used for tuning; report the `test` set. `app` is about using SeeC itself.
"""
import argparse
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "rag"))
from guide_cards import COVERED, GuideCards  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--set", choices=["dev", "test", "app"])
args = parser.parse_args()
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
cards = GuideCards()
cards.refresh()
known = {e.id for e in cards._entries}
data = json.loads((ROOT / "eval/datasets/guide_lookup.json").read_text(encoding="utf-8"))
results = {}
for name in [args.set] if args.set else ["dev", "test", "app"]:
    top1 = top2 = used = given = wrong = 0
    times, notes = [], []
    for q, expected in data[name]["match"]:
        want = set(expected.split("|"))
        assert want <= known, want - known
        t = time.perf_counter()
        found = cards.find(q)
        direct = cards.direct_answer(q, found)
        times.append((time.perf_counter() - t) * 1000)
        ids = [m.entry.id for m in found]
        top1 += bool(ids) and ids[0] in want
        top2 += bool(want & set(ids))
        used += bool(ids) and ids[0] in want and found[0].coverage >= COVERED
        given += direct is not None
        bad = direct is not None and direct.id not in want
        wrong += bad
        if bad or not want & set(ids[:1]):
            notes.append(f"  {'WRONG ANSWER' if bad else 'not first'}: {q} -> {ids}")
    traps = 0
    for q in data[name]["trap"]:
        found = cards.find(q)
        direct = cards.direct_answer(q, found)
        if direct:
            traps += 1
            notes.append(f"  TRAP ANSWERED: {q} -> {direct.id} ({found[0].exact:.2f})")
    n, m = len(data[name]["match"]), len(data[name]["trap"])
    results[name] = {"questions": n, "top1": top1, "top2": top2, "right_card_reaches_model": used, "answered_directly": given, "wrong_direct": wrong,
                     "traps": m, "traps_answered": traps, "median_ms": round(statistics.median(times), 2), "max_ms": round(max(times), 2)}
    print(f"{name}: first {top1}/{n}, top two {top2}/{n}, right one used {used}/{n}, answered directly {given}/{n} ({wrong} wrong), "
          f"traps answered {traps}/{m}, median {results[name]['median_ms']} ms")
    print("\n".join(notes))
if not args.set:
    out = ROOT / "eval/results/guide_lookup.json"
    out.write_text(json.dumps(results, indent=1) + "\n", encoding="utf-8")
