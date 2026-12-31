#!/usr/bin/env python3
"""
Response time of the AI tutor (contribution C2, speed).

    python scripts/eval/evaluate_tutor_speed.py [--runs 10]      (or: npm run eval:tutor-speed)

Needs the tutor server running (npm run dev, or npm run tutor-server). To measure Local Offline
Mode, run a tutor server with SEEC_CLOUD_AI=off (and llama-server, which npm run dev starts) and
pass its address with --base. Sends AI hint requests
(attempts >= 1, so the written hint is skipped) and chat questions for a spread of levels, and
records the time to answer, the AI mode that answered (online / local) and failures. Results go to
eval/results/tutor_speed.json, keyed by mode, so running it once per mode builds the comparison.
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://127.0.0.1:8000"  # not localhost: Windows tries IPv6 first, which adds about 2 s to each request
LEVELS = ["printf_node", "variable_node", "if_node", "for_loop_node", "array_node", "malloc_node"]
QUESTIONS = ["Why do I need a semicolon here?", "What does this node do?", "Why is my output empty?"]


def call(path: str, body: dict | None = None, timeout: float = 180) -> tuple[dict, float]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json"})
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        payload = json.loads(resp.read())
    return payload, (time.perf_counter() - t0)


def percentile(values: list[float], p: float) -> float:
    values = sorted(values)
    return values[min(len(values) - 1, round(p * (len(values) - 1)))]


def main() -> int:
    global BASE
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=10, help="requests per kind")
    parser.add_argument("--base", default=BASE, help="tutor server address")
    args = parser.parse_args()
    BASE = args.base.rstrip("/")
    try:
        health, _ = call("/api/tutor/health", timeout=10)
    except (urllib.error.URLError, OSError) as exc:
        print(f"tutor server not reachable at {BASE}: {exc}. Start it with npm run dev.", file=sys.stderr)
        return 1
    print(f"tutor server up; AI status: {json.dumps(health.get('llm'))[:200]}")

    samples: dict[str, dict[str, list[float]]] = {}
    failures: dict[str, int] = {}
    for kind in ("hint", "chat"):
        for i in range(args.runs):
            level = LEVELS[i % len(LEVELS)]
            try:
                if kind == "hint":
                    reply, seconds = call("/api/tutor/hint", {"levelId": level, "stepIndex": 0, "attempts": 1})
                    mode = reply.get("mode", "?") if reply.get("source") == "ai" else "written fallback"
                else:
                    question = QUESTIONS[i % len(QUESTIONS)]
                    reply, seconds = call("/api/tutor/chat", {"levelId": level, "stepIndex": 0,
                                                              "messages": [{"role": "user", "content": question}]})
                    mode = reply.get("mode", "?")
            except (urllib.error.URLError, OSError) as exc:
                failures[kind] = failures.get(kind, 0) + 1
                print(f"  {kind} {i + 1}: failed ({exc})")
                continue
            samples.setdefault(mode, {}).setdefault(kind, []).append(seconds)
            print(f"  {kind} {i + 1}/{args.runs}: {seconds:5.2f} s ({mode})")

    summary = {
        mode: {kind: {"n": len(v), "median_s": statistics.median(v), "p95_s": percentile(v, 0.95),
                      "first_s": v[0], "max_s": max(v)} for kind, v in kinds.items()}
        for mode, kinds in samples.items()
    }
    out_path = ROOT / "eval" / "results" / "tutor_speed.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    previous = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {"modes": {}}
    previous["modes"].update(summary)
    previous["generatedAt"] = datetime.now(timezone.utc).isoformat()
    previous["failures"] = failures
    out_path.write_text(json.dumps(previous, indent=2) + "\n", encoding="utf-8")

    for mode, kinds in summary.items():
        for kind, s in kinds.items():
            print(f"{mode:16} {kind:5} n={s['n']:2}  median {s['median_s']:5.2f} s  p95 {s['p95_s']:5.2f} s  first {s['first_s']:5.2f} s")
    print("Saved eval/results/tutor_speed.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
