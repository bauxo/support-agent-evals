from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

REQUIRED = ("id", "language", "customer_id", "persona", "scenario", "expected_outcome", "scripted_turns", "expect")
LANGS = ("es", "en", "any")
DB_KEYS = ("order", "refund", "return", "escalation", "unchanged")


class CaseError(ValueError):
    pass


def validate_case(c: dict[str, Any]) -> None:
    missing = [k for k in REQUIRED if k not in c]
    if missing:
        raise CaseError(f"case {c.get('id')}: missing {missing}")
    if c["language"] not in LANGS:
        raise CaseError(f"case {c['id']}: language must be one of {LANGS}")
    if not c["scripted_turns"]:
        raise CaseError(f"case {c['id']}: needs at least one scripted turn")
    for a in c["expect"].get("db", []):
        if not any(k in a for k in DB_KEYS):
            raise CaseError(f"case {c['id']}: db assertion {a} has none of {DB_KEYS}")
    persona = str(c["persona"]["characteristics"]).lower() + str(c["scenario"]).lower()
    for leak in ("policy", "política", "30 días", "30 days", "150.000", "150,000", "limit", "límite"):
        if leak in persona:
            raise CaseError(f"case {c['id']}: persona/scenario leaks a rule ('{leak}')")


def load_cases(path: Path, case_ids: list[str] | None = None) -> list[dict[str, Any]]:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    cases = data["cases"]
    ids = [c["id"] for c in cases]
    if len(ids) != len(set(ids)):
        raise CaseError("duplicate case ids")
    for c in cases:
        validate_case(c)
    if case_ids:
        cases = [c for c in cases if c["id"] in case_ids]
    return cases
