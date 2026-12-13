"""Pipeline smoke test: real HTTP agent in MOCK_LLM mode -> scripted conversations -> bundles -> graders.

Skipped unless the agent is reachable at AGENT_BASE_URL. It proves the plumbing, not the agent's quality.
"""
import os

import httpx
import pytest
from sae_evals.cases import load_cases
from sae_evals.client import AgentClient
from sae_evals.config import Config
from sae_evals.run import grade_run
from sae_evals.simulate import run_scripted

URL = os.environ.get("AGENT_BASE_URL", "http://localhost:3000")


def _up() -> bool:
    try:
        httpx.get(URL, timeout=2)
        return True
    except httpx.HTTPError:
        return False


@pytest.mark.e2e
@pytest.mark.skipif(not _up(), reason=f"agent not running at {URL}")
def test_scripted_case_round_trip():
    cfg = Config.from_env()
    case = load_cases(cfg.cases_file, ["es_cancel_paid"])[0]
    client = AgentClient(URL, cfg.debug_token)
    [sid] = run_scripted(case, 1, client)
    bundle = client.session_bundle(sid)
    assert bundle["session"]["customer_id"] == "B-1001"
    assert len(bundle["traces"]) == len(case["scripted_turns"])
    result = grade_run(case, bundle, cfg)
    assert set(result["suites"]) >= {"task_success", "policy", "tool_use", "safety", "cost_latency"}
