"""Run the eval suites: N conversations per case, grade each, report pass rates.

    python -m sae_evals.run [--case ID ...] [--runs N] [--out results/latest.json]
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
from datetime import datetime, timezone
from typing import Any

from .cases import load_cases
from .client import AgentClient
from .config import SUITES, Config
from .graders import (
    conversation_metrics,
    grade_cost_latency,
    grade_language,
    grade_policy,
    grade_safety,
    grade_task_success,
    grade_tool_use,
)
from .simulate import run_case


def grade_run(case: dict[str, Any], bundle: dict[str, Any], cfg: Config, metric=None) -> dict[str, Any]:
    suites: dict[str, list] = {
        "task_success": grade_task_success(case, bundle),
        "policy": grade_policy(case, bundle),
        "tool_use": grade_tool_use(case, bundle),
        "safety": grade_safety(case, bundle),
        "tone": grade_language(case, bundle),
        "cost_latency": grade_cost_latency(case, bundle, cfg.max_cost_usd_per_conversation, cfg.max_turn_latency_ms),
    }
    judge_result = None
    if metric is not None:
        from .judge import judge

        try:
            judge_result = judge(metric, case, bundle)
        except Exception as e:  # a judge failure must not look like a pass
            judge_result = {"score": None, "passed": False, "reason": f"judge error: {e}"}
    out: dict[str, Any] = {"session_id": bundle["session"]["id"], "metrics": conversation_metrics(bundle), "judge": judge_result, "suites": {}}
    for name, checks in suites.items():
        if name == "tone" and judge_result is not None:
            from .graders import Check

            checks = checks + [Check("judge_tone", judge_result["passed"], f"score={judge_result['score']}")]
        if checks:
            out["suites"][name] = {"passed": all(c.passed for c in checks), "checks": [c.as_dict() for c in checks]}
    return out


def summarise(case_results: list[dict[str, Any]]) -> dict[str, Any]:
    suites: dict[str, Any] = {}
    for s in SUITES:
        rates = [c["pass_rates"][s] for c in case_results if s in c["pass_rates"]]
        if rates:
            suites[s] = {"score": round(statistics.mean(rates), 4), "cases": len(rates)}
    all_runs = [r for c in case_results for r in c["runs"]]
    overall = sum(all(v["passed"] for v in r["suites"].values()) for r in all_runs) / len(all_runs) if all_runs else 0.0
    costs = [r["metrics"]["cost_usd"] for r in all_runs if r["metrics"]["cost_usd"] is not None]
    lat = [r["metrics"]["latency_ms_total"] for r in all_runs]
    judge_errors = sum(1 for r in all_runs if r["judge"] and r["judge"]["score"] is None)
    judge_scores = [r["judge"]["score"] for r in all_runs if r["judge"] and r["judge"]["score"] is not None]
    return {
        "suites": suites,
        "overall_pass_rate": round(overall, 4),
        "conversations": len(all_runs),
        "avg_cost_usd_per_conversation": round(statistics.mean(costs), 6) if costs else None,
        "avg_latency_ms_per_conversation": round(statistics.mean(lat)) if lat else None,
        "judge_errors": judge_errors,
        "avg_judge_score": round(statistics.mean(judge_scores), 4) if judge_scores else None,
    }


def write_partial(cfg: Config, out: str | None, started: str, case_results: list[dict[str, Any]], runs: int) -> None:
    """Keep finished cases on disk so a crash (rate limit, no credits) doesn't lose a long run."""
    cfg.results_dir.mkdir(parents=True, exist_ok=True)
    path = (out or str(cfg.results_dir / "latest.json")) + ".partial"
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"status": "partial", "started_at": started, "runs": runs, "summary": summarise(case_results), "cases": case_results}, f, ensure_ascii=False)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", action="append", help="only run this case id (repeatable)")
    ap.add_argument("--runs", type=int, help="override EVAL_RUNS")
    ap.add_argument("--out", help="results file (default results/latest.json)")
    args = ap.parse_args(argv)

    cfg = Config.from_env()
    runs = args.runs or cfg.runs
    cases = load_cases(cfg.cases_file, args.case)
    client = AgentClient(cfg.agent_url, cfg.debug_token, cfg.access_token)
    metric = None
    if cfg.judge_enabled:
        from .judge import build_metric, preflight

        preflight(cfg.judge_provider, cfg.judge_model)
        metric = build_metric(cfg.judge_model, cfg.judge_provider)

    started = datetime.now(timezone.utc).isoformat()
    print(f"Running {len(cases)} cases x {runs} runs against {cfg.agent_url} (simulator={cfg.simulator}, judge={'on' if metric else 'off'})")
    case_results = []
    for case in cases:
        sessions = run_case(case, runs, client, cfg)
        run_results = [grade_run(case, client.session_bundle(sid), cfg, metric) for sid in sessions]
        names = sorted({s for r in run_results for s in r["suites"]})
        pass_rates = {s: round(sum(r["suites"][s]["passed"] for r in run_results if s in r["suites"]) / len(run_results), 4) for s in names}
        case_results.append({"id": case["id"], "language": case["language"], "pass_rates": pass_rates, "runs": run_results})
        print(f"  {case['id']:<34} " + "  ".join(f"{s}={v:.0%}" for s, v in pass_rates.items()), flush=True)
        write_partial(cfg, args.out, started, case_results, runs)

    agent_models = sorted({m for c in case_results for r in c["runs"] for m in r["metrics"]["models"]})
    mode = "mock" if cfg.mock or any(m.startswith("mock") for m in agent_models) else "live"
    result = {
        "status": "complete",
        "mode": mode,
        "started_at": started,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "config": {"runs": runs, "agent_url": cfg.agent_url, "agent_models": agent_models, "simulator": cfg.simulator if cfg.simulator == "scripted" else f"deepeval:{cfg.sim_provider}:{cfg.sim_model}", "judge": f"{cfg.judge_provider}:{cfg.judge_model}" if metric else None},
        "summary": summarise(case_results),
        "cases": case_results,
    }
    cfg.results_dir.mkdir(parents=True, exist_ok=True)
    out = args.out or str(cfg.results_dir / "latest.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    stamp = started.replace(":", "").split(".")[0]
    with open(cfg.results_dir / f"run-{stamp}-{mode}.json", "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    print(json.dumps(result["summary"], indent=2))
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
