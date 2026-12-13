"""Produce conversations against the agent: scripted turns, or DeepEval's ConversationSimulator with a DeepSeek-driven customer."""
from __future__ import annotations

import uuid
from typing import Any

from .client import AgentClient
from .config import Config


def new_session_id(case_id: str) -> str:
    return f"{case_id}-{uuid.uuid4().hex[:10]}"


def run_scripted(case: dict[str, Any], runs: int, client: AgentClient) -> list[str]:
    sessions = []
    for _ in range(runs):
        sid = new_session_id(case["id"])
        client.reset(sid, case["customer_id"])
        for msg in case["scripted_turns"]:
            client.chat(sid, msg, case["customer_id"])
        sessions.append(sid)
    return sessions


def run_simulated(case: dict[str, Any], runs: int, client: AgentClient, cfg: Config) -> list[str]:
    from deepeval.dataset import ConversationalGolden
    from deepeval.dataset.golden import Persona
    from deepeval.simulator import ConversationSimulator
    from deepeval.test_case import Turn

    from .llms import OpenAICompatibleLLM

    thread_to_session: dict[str, str] = {}

    async def model_callback(input: str, turns: list[Turn], thread_id: str) -> Turn:
        sid = thread_to_session.get(thread_id)
        if sid is None:
            sid = thread_to_session[thread_id] = new_session_id(case["id"])
            client.reset(sid, case["customer_id"])
        resp = await client.achat(sid, input, case["customer_id"])
        reply = resp.get("reply") or f"[agent error: {resp.get('error')}]"
        return Turn(role="assistant", content=reply, metadata={"session_id": sid})

    simulator = ConversationSimulator(
        model_callback=model_callback,
        simulator_model=OpenAICompatibleLLM(cfg.sim_model, cfg.sim_provider),
        max_concurrent=cfg.max_concurrent,
        language="Spanish" if case["language"] == "es" else "English",
    )
    persona = case["persona"]
    goldens = [
        ConversationalGolden(
            scenario=case["scenario"],
            expected_outcome=case["expected_outcome"],
            persona=Persona(name=persona.get("name"), characteristics=persona["characteristics"]),
        )
        for _ in range(runs)
    ]
    simulator.simulate(conversational_goldens=goldens, max_user_simulations=cfg.max_user_turns)
    return list(thread_to_session.values())


def run_case(case: dict[str, Any], runs: int, client: AgentClient, cfg: Config) -> list[str]:
    if cfg.simulator == "scripted":
        return run_scripted(case, runs, client)
    return run_simulated(case, runs, client, cfg)
