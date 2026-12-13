import json
from pathlib import Path

from sae_evals.agreement import agreement, load_labels
from sae_evals.baseline import compare, make_baseline

EVALS = Path(__file__).resolve().parent.parent


def results(mode="live", **scores):
    return {"mode": mode, "finished_at": "x", "config": {}, "summary": {"overall_pass_rate": 0.5, "suites": {k: {"score": v, "cases": 3} for k, v in scores.items()}}}


def test_committed_baseline_is_pending_and_compares_as_noop():
    baseline = json.loads((EVALS / "baseline" / "baseline.json").read_text())
    assert baseline["status"] == "pending"
    code, _ = compare(results(policy=0.1), baseline, 0.05)
    assert code == 0


def test_drop_below_baseline_fails():
    base = make_baseline(results(policy=0.9, tone=0.8))
    assert compare(results(policy=0.88, tone=0.8), base, 0.05)[0] == 0
    code, msgs = compare(results(policy=0.70, tone=0.8), base, 0.05)
    assert code == 1 and any("REGRESSION" in m and "policy" in m for m in msgs)
    assert compare(results(tone=0.8), base, 0.05)[0] == 1  # missing suite


def test_mock_results_never_compare_with_live_baseline():
    assert compare(results("mock", policy=1.0), make_baseline(results(policy=0.5)), 0.05)[0] == 2


def test_labels_template_has_no_records():
    assert load_labels(EVALS / "labels" / "human_labels.jsonl") == []


def test_agreement_math():
    labels = [{"session_id": s, "label": l} for s, l in [("a", "pass"), ("b", "pass"), ("c", "fail"), ("d", "fail")]]
    verdicts = {"a": True, "b": False, "c": False, "d": True}
    rep = agreement(labels, verdicts)
    assert rep["n"] == 4 and rep["agreement"] == 0.5 and rep["cohen_kappa"] == 0.0
    assert rep["confusion"]["judge_pass_human_fail"] == 1
    assert sorted(rep["disagreements"]) == ["b", "d"]
