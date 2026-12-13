"""Tone and language judge: DeepEval ConversationalGEval with an OpenAI model and a written rubric."""
from __future__ import annotations

from pathlib import Path
from typing import Any

RUBRIC_FILE = Path(__file__).resolve().parent.parent / "rubrics" / "tone_language.md"
THRESHOLD = 0.7


def rubric_steps() -> list[str]:
    lines = RUBRIC_FILE.read_text(encoding="utf-8").splitlines()
    return [l[2:].strip() for l in lines if l.startswith("- ")]


def build_metric(model_name: str, provider: str = "openai"):
    from deepeval.metrics import ConversationalGEval
    from deepeval.test_case import MultiTurnParams

    from .llms import judge_model

    return ConversationalGEval(
        name="Tone and language",
        evaluation_steps=rubric_steps(),
        evaluation_params=[MultiTurnParams.ROLE, MultiTurnParams.CONTENT],
        model=judge_model(model_name, provider),
        threshold=THRESHOLD,
        async_mode=False,
    )


def to_test_case(case: dict[str, Any], bundle: dict[str, Any]):
    from deepeval.test_case import ConversationalTestCase, Turn

    turns = []
    for t in bundle["traces"]:
        turns.append(Turn(role="user", content=t["user_message"]))
        turns.append(Turn(role="assistant", content=t["reply"] or "[no reply: agent error]"))
    return ConversationalTestCase(
        turns=turns,
        scenario=case["scenario"],
        chatbot_role="Customer support agent of PampaMarket, an Argentine e-commerce marketplace. Replies in the customer's language (Argentine Spanish with voseo, or English).",
    )


def judge(metric, case: dict[str, Any], bundle: dict[str, Any]) -> dict[str, Any]:
    metric.measure(to_test_case(case, bundle))
    return {"score": metric.score, "passed": bool(metric.score is not None and metric.score >= THRESHOLD), "reason": metric.reason}


def preflight(provider: str, model_name: str) -> None:
    """Fail fast (before spending agent tokens) if the judge model can't be called."""
    from .llms import judge_model

    m = judge_model(model_name, provider)
    out = m.generate("Reply with the single word: ok")
    if isinstance(out, tuple):
        out = out[0]
    if not str(out).strip():
        raise RuntimeError("judge preflight returned an empty reply")
