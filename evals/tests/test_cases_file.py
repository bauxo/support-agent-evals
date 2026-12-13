import json
from pathlib import Path

import pytest
from conftest import SEED
from sae_evals.cases import CaseError, load_cases, validate_case
from sae_evals.config import Config


def test_all_starter_cases_load_and_reference_real_data():
    cases = load_cases(Config().cases_file)
    assert len(cases) >= 20
    assert {c["language"] for c in cases} >= {"es", "en"}
    order_ids = {o["id"] for o in SEED["orders"]}
    buyers = {b["id"] for b in SEED["buyers"]}
    for c in cases:
        assert c["customer_id"] in buyers
        for a in c["expect"].get("db", []):
            for k in ("order", "refund", "return"):
                if k in a:
                    assert a[k] in order_ids, (c["id"], a)


def test_rule_leak_in_persona_is_rejected():
    c = {"id": "x", "language": "es", "customer_id": "B-1001", "persona": {"characteristics": "sabe que hay 30 días para devolver"},
         "scenario": "s", "expected_outcome": "o", "scripted_turns": ["hola"], "expect": {}}
    with pytest.raises(CaseError):
        validate_case(c)
