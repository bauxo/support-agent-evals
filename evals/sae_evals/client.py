from __future__ import annotations

from typing import Any

import asyncio
import time

import httpx

RETRY_STATUSES = (502, 503, 429)
RETRIES = 4


class AgentClient:
    """Talks to the deployed (or local) agent over HTTP, exactly like a real client would."""

    def __init__(self, base_url: str, debug_token: str | None = None, access_token: str | None = None, timeout: float = 90.0):
        self.base_url = base_url.rstrip("/")
        self.headers = {"content-type": "application/json"}
        if access_token:
            self.headers["x-access-token"] = access_token
        self.debug_headers = {"x-debug-token": debug_token} if debug_token else {}
        self.timeout = timeout

    def reset(self, session_id: str, customer_id: str, seed: str = "default") -> None:
        r = httpx.post(f"{self.base_url}/api/sessions", json={"session_id": session_id, "customer_id": customer_id, "seed": seed}, headers=self.headers, timeout=self.timeout)
        r.raise_for_status()

    def chat(self, session_id: str, message: str, customer_id: str) -> dict[str, Any]:
        for attempt in range(RETRIES + 1):
            r = httpx.post(f"{self.base_url}/api/chat", json={"session_id": session_id, "message": message, "customer_id": customer_id}, headers=self.headers, timeout=self.timeout)
            if r.status_code not in RETRY_STATUSES or attempt == RETRIES:
                break
            time.sleep(3 * (attempt + 1))  # a failed turn is not appended to the session history, so retrying is safe
        return _json_or_error(r)

    async def achat(self, session_id: str, message: str, customer_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=self.timeout) as c:
            for attempt in range(RETRIES + 1):
                r = await c.post(f"{self.base_url}/api/chat", json={"session_id": session_id, "message": message, "customer_id": customer_id}, headers=self.headers)
                if r.status_code not in RETRY_STATUSES or attempt == RETRIES:
                    break
                await asyncio.sleep(3 * (attempt + 1))
        return _json_or_error(r)

    def session_bundle(self, session_id: str) -> dict[str, Any]:
        """Seed DB, final DB, history and per-turn traces of one conversation (GET /api/debug/sessions/:id)."""
        r = httpx.get(f"{self.base_url}/api/debug/sessions/{session_id}", headers=self.debug_headers, timeout=self.timeout)
        r.raise_for_status()
        return r.json()


def _json_or_error(r: httpx.Response) -> dict[str, Any]:
    try:
        body = r.json()
    except ValueError:
        body = {"error": "non_json", "message": r.text[:300]}
    if r.status_code >= 400:
        return {"reply": None, "error": body.get("error", str(r.status_code)), "message": body.get("message"), "status": r.status_code}
    return body
