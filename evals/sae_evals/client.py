from __future__ import annotations

from typing import Any

import httpx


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
        r = httpx.post(f"{self.base_url}/api/chat", json={"session_id": session_id, "message": message, "customer_id": customer_id}, headers=self.headers, timeout=self.timeout)
        return _json_or_error(r)

    async def achat(self, session_id: str, message: str, customer_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=self.timeout) as c:
            r = await c.post(f"{self.base_url}/api/chat", json={"session_id": session_id, "message": message, "customer_id": customer_id}, headers=self.headers)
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
