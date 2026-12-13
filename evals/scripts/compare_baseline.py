"""Fail CI when a suite score drops below the baseline.

    python scripts/compare_baseline.py [--results results/latest.json] [--baseline baseline/baseline.json]
                                       [--tolerance 0.05] [--update]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from sae_evals.baseline import compare, make_baseline  # noqa: E402

EVALS = Path(__file__).resolve().parent.parent


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", default=str(EVALS / "results" / "latest.json"))
    ap.add_argument("--baseline", default=str(EVALS / "baseline" / "baseline.json"))
    ap.add_argument("--tolerance", type=float, default=float(os.environ.get("BASELINE_TOLERANCE", "0.05")))
    ap.add_argument("--update", action="store_true", help="overwrite the baseline with these results (live runs only)")
    args = ap.parse_args()

    results = json.loads(Path(args.results).read_text(encoding="utf-8"))
    if args.update:
        if results.get("mode") != "live":
            print("Refusing to record a baseline from a mock run. Mock scores mean nothing.")
            return 2
        Path(args.baseline).write_text(json.dumps(make_baseline(results), indent=2) + "\n", encoding="utf-8")
        print(f"Baseline updated from {args.results}")
        return 0
    baseline = json.loads(Path(args.baseline).read_text(encoding="utf-8"))
    code, msgs = compare(results, baseline, args.tolerance)
    print("\n".join(msgs))
    return code


if __name__ == "__main__":
    sys.exit(main())
