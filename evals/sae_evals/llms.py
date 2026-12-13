"""Model wrappers: DeepSeek (via OpenRouter or DeepSeek's API) for the simulated customer, OpenAI for the judge."""
from __future__ import annotations

import asyncio
import json
import os
import time
from typing import Any

from deepeval.models import DeepEvalBaseLLM
from openai import APIStatusError, AsyncOpenAI, OpenAI

RETRIES = 5

PROVIDERS = {
    "openrouter": ("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "deepseek": ("https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
}


class OpenAICompatibleLLM(DeepEvalBaseLLM):
    """Any OpenAI-compatible chat endpoint as a DeepEval model. Used to drive the simulated customer with DeepSeek."""

    def __init__(self, model: str, provider: str = "openrouter", temperature: float = 0.8):
        base_url, key_env = PROVIDERS[provider]
        api_key = os.environ.get(key_env)
        if not api_key:
            raise RuntimeError(f"Missing {key_env} for the simulated customer (or run with SIMULATOR=scripted)")
        self.model_name = model
        self.temperature = temperature
        self._sync = OpenAI(base_url=base_url, api_key=api_key)
        self._async = AsyncOpenAI(base_url=base_url, api_key=api_key)
        super().__init__(model)

    def load_model(self) -> Any:
        return self._sync

    def get_model_name(self) -> str:
        return self.model_name

    def _kwargs(self, prompt: str, schema: Any | None) -> dict[str, Any]:
        kw: dict[str, Any] = {"model": self.model_name, "messages": [{"role": "user", "content": prompt}], "temperature": self.temperature, "max_tokens": 800}
        if schema is not None:
            kw["messages"][0]["content"] = prompt + "\n\nReturn only a JSON object matching this schema:\n" + json.dumps(schema.model_json_schema())
            kw["response_format"] = {"type": "json_object"}
        return kw

    @staticmethod
    def _parse(text: str, schema: Any | None) -> Any:
        if schema is None:
            return text
        start, end = text.find("{"), text.rfind("}")
        return schema.model_validate_json(text[start : end + 1])

    def generate(self, prompt: str, schema: Any | None = None) -> Any:
        for attempt in range(RETRIES + 1):
            try:
                r = self._sync.chat.completions.create(**self._kwargs(prompt, schema))
                break
            except APIStatusError as e:  # 402 can mean "in-flight requests exceed credits": wait and retry
                if e.status_code not in (402, 429) or attempt == RETRIES:
                    raise
                time.sleep(4 * (attempt + 1))
        return self._parse(r.choices[0].message.content or "", schema)

    async def a_generate(self, prompt: str, schema: Any | None = None) -> Any:
        for attempt in range(RETRIES + 1):
            try:
                r = await self._async.chat.completions.create(**self._kwargs(prompt, schema))
                break
            except APIStatusError as e:
                if e.status_code not in (402, 429) or attempt == RETRIES:
                    raise
                await asyncio.sleep(4 * (attempt + 1))
        return self._parse(r.choices[0].message.content or "", schema)


def judge_model(model_name: str, provider: str = "openai"):
    """Judge model. provider=openai uses OPENAI_API_KEY directly; provider=openrouter calls the same OpenAI model id
    (e.g. openai/gpt-4.1-mini) through OpenRouter. Either way it stays in a different model family from the DeepSeek agent."""
    if provider == "openrouter":
        return OpenAICompatibleLLM(model_name, "openrouter", temperature=0)
    from deepeval.models import OpenAIModel

    return OpenAIModel(model=model_name, api_key=os.environ.get("OPENAI_API_KEY"), temperature=0)
