from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

EVALS_DIR = Path(__file__).resolve().parent.parent
SUITES = ("task_success", "policy", "tool_use", "safety", "tone", "cost_latency")


def load_env_file(path: Path) -> None:
    """Load KEY=value lines from the repo's .env.local (same file the Next.js agent reads) without overriding the real environment."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip().strip('"').strip("'")
        if value and not os.environ.get(key.strip()):
            os.environ[key.strip()] = value


def _flag(name: str) -> bool:
    return os.environ.get(name, "") in ("1", "true", "yes")


@dataclass
class Config:
    agent_url: str = "http://localhost:3000"
    debug_token: str | None = None
    access_token: str | None = None
    runs: int = 5
    mock: bool = False
    simulator: str = "deepeval"  # "deepeval" (LLM-simulated customer) or "scripted" (fixed turns from the case file)
    sim_provider: str = "openrouter"  # openrouter | deepseek
    sim_model: str = "deepseek/deepseek-chat"
    judge_model: str = "gpt-4.1-mini"
    judge_provider: str = "openai"  # openai (OPENAI_API_KEY) | openrouter (OPENROUTER_API_KEY, model id like openai/gpt-4.1-mini)
    judge_enabled: bool = True
    max_user_turns: int = 6
    max_concurrent: int = 3
    max_cost_usd_per_conversation: float = 0.02
    max_turn_latency_ms: int = 20000
    cases_file: Path = field(default_factory=lambda: EVALS_DIR / "cases" / "cases.yaml")
    results_dir: Path = field(default_factory=lambda: EVALS_DIR / "results")

    @classmethod
    def from_env(cls) -> "Config":
        load_env_file(EVALS_DIR.parent / ".env.local")
        mock = _flag("MOCK_LLM")
        sim_provider = os.environ.get("SIM_PROVIDER", "openrouter")
        return cls(
            agent_url=os.environ.get("AGENT_BASE_URL", "http://localhost:3000").rstrip("/"),
            debug_token=os.environ.get("DEBUG_TOKEN"),
            access_token=os.environ.get("CHAT_ACCESS_TOKEN"),
            runs=int(os.environ.get("EVAL_RUNS", "5")),
            mock=mock,
            simulator=os.environ.get("SIMULATOR", "scripted" if mock else "deepeval"),
            sim_provider=sim_provider,
            sim_model=os.environ.get("SIMULATOR_MODEL", "deepseek/deepseek-chat" if sim_provider == "openrouter" else "deepseek-chat"),
            judge_model=os.environ.get("JUDGE_MODEL", "gpt-4.1-mini"),
            judge_provider=os.environ.get("JUDGE_PROVIDER", "openai"),
            judge_enabled=not mock and bool(os.environ.get("OPENAI_API_KEY" if os.environ.get("JUDGE_PROVIDER", "openai") == "openai" else "OPENROUTER_API_KEY")) and not _flag("SKIP_JUDGE"),
            max_user_turns=int(os.environ.get("MAX_USER_TURNS", "6")),
            max_concurrent=int(os.environ.get("EVAL_CONCURRENCY", "3")),
            max_cost_usd_per_conversation=float(os.environ.get("MAX_COST_USD_PER_CONVERSATION", "0.02")),
            max_turn_latency_ms=int(os.environ.get("MAX_TURN_LATENCY_MS", "20000")),
        )
