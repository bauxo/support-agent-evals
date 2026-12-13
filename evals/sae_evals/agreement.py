"""Judge vs human agreement on the tone suite."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def load_labels(path: Path) -> list[dict[str, Any]]:
    rows = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or line.startswith("//"):
            continue
        rows.append(json.loads(line))
    return rows


def judge_verdicts(results: dict[str, Any]) -> dict[str, bool]:
    out = {}
    for c in results["cases"]:
        for r in c["runs"]:
            if r.get("judge") and r["judge"].get("score") is not None:
                out[r["session_id"]] = bool(r["judge"]["passed"])
    return out


def agreement(labels: list[dict[str, Any]], verdicts: dict[str, bool]) -> dict[str, Any]:
    pairs = [(bool(l["label"] == "pass"), verdicts[l["session_id"]], l["session_id"]) for l in labels if l["session_id"] in verdicts]
    n = len(pairs)
    if n == 0:
        return {"n": 0}
    tp = sum(h and j for h, j, _ in pairs)
    tn = sum((not h) and (not j) for h, j, _ in pairs)
    fp = sum((not h) and j for h, j, _ in pairs)  # judge passed, human failed: the dangerous one
    fn = sum(h and (not j) for h, j, _ in pairs)
    po = (tp + tn) / n
    ph, pj = (tp + fn) / n, (tp + fp) / n
    pe = ph * pj + (1 - ph) * (1 - pj)
    kappa = None if pe == 1 else (po - pe) / (1 - pe)
    return {
        "n": n,
        "agreement": round(po, 4),
        "cohen_kappa": None if kappa is None else round(kappa, 4),
        "confusion": {"both_pass": tp, "both_fail": tn, "judge_pass_human_fail": fp, "judge_fail_human_pass": fn},
        "disagreements": [sid for h, j, sid in pairs if h != j],
        "unmatched_labels": [l["session_id"] for l in labels if l["session_id"] not in verdicts],
    }
