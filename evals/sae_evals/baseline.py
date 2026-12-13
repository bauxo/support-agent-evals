"""Compare a results file with the stored baseline. A suite score below baseline - tolerance is a regression."""
from __future__ import annotations

from typing import Any


def compare(results: dict[str, Any], baseline: dict[str, Any], tolerance: float) -> tuple[int, list[str]]:
    """Returns (exit_code, messages). 0 = ok or nothing to compare, 1 = regression, 2 = not comparable."""
    msgs: list[str] = []
    if baseline.get("status") == "pending":
        return 0, ["Baseline is PENDING (no real run recorded yet). Nothing to compare. Record one with --update after a live run."]
    if results.get("mode") != baseline.get("mode"):
        return 2, [f"Not comparable: results are '{results.get('mode')}' but the baseline is '{baseline.get('mode')}'."]
    code = 0
    cur = results["summary"]["suites"]
    for suite, b in baseline["summary"]["suites"].items():
        if suite not in cur:
            msgs.append(f"MISSING  {suite}: in baseline ({b['score']:.2%}) but not in results")
            code = 1
            continue
        delta = cur[suite]["score"] - b["score"]
        status = "REGRESSION" if delta < -tolerance else "ok"
        if status != "ok":
            code = 1
        msgs.append(f"{status:<10} {suite:<13} baseline {b['score']:.2%}  now {cur[suite]['score']:.2%}  ({delta:+.2%})")
    return code, msgs


def make_baseline(results: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": "recorded",
        "mode": results["mode"],
        "recorded_from": results.get("finished_at"),
        "config": results["config"],
        "summary": {"suites": results["summary"]["suites"], "overall_pass_rate": results["summary"]["overall_pass_rate"]},
    }
