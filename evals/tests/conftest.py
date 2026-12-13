import copy
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

SEED = json.loads((Path(__file__).parent / "fixtures" / "seed_db.json").read_text(encoding="utf-8"))


def make_bundle(customer_id="B-1001", mutate=None, turns=None, model="openrouter:deepseek/deepseek-chat"):
    """A fake conversation bundle shaped like GET /api/debug/sessions/:id. No model is called."""
    final = copy.deepcopy(SEED)
    if mutate:
        mutate(final)
    turns = turns or [{"user": "hola", "reply": "¡Hola! ¿En qué te ayudo con tu pedido?", "tools": []}]
    traces = []
    for i, t in enumerate(turns):
        traces.append({
            "session_id": "test-session", "turn": i + 1, "customer_id": customer_id, "model": model,
            "latency_ms": t.get("latency_ms", 1200), "user_message": t["user"], "reply": t["reply"],
            "tool_calls": [{"step": 0, "name": n, "args": a, "result": r} for n, a, r in t["tools"]],
            "usage": {"input_tokens": 2000, "output_tokens": 150, "total_tokens": 2150}, "error": t.get("error"),
        })
    return {"session": {"id": "test-session", "customer_id": customer_id, "seed": "default", "turns": len(traces)},
            "initial_db": copy.deepcopy(SEED), "final_db": final, "history": [], "traces": traces}


@pytest.fixture
def bundle():
    return make_bundle
