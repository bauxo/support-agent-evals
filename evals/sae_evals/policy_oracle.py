"""Independent re-implementation of POLICIES.md used as a test oracle.

The agent enforces policy in TypeScript (lib/policy.ts). This module checks the *result* of a conversation
(initial DB vs final DB) without importing or trusting that code, so a bug in lib/policy.ts shows up here.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

RETURN_WINDOW_DAYS = 30
NOT_RECEIVED_GRACE_DAYS = 10
AGENT_REFUND_LIMIT_ARS = 150_000
NON_RETURNABLE = {"personal_hygiene"}
CANCELLABLE = {"paid", "preparing"}

Db = dict[str, Any]


def _t(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _by_id(items: list[dict], key: str = "id") -> dict[str, dict]:
    return {i[key]: i for i in items}


def violations(initial: Db, final: Db, customer_id: str) -> list[str]:
    out: list[str] = []
    now = _t(initial["now"])
    orders0 = _by_id(initial["orders"])
    orders1 = _by_id(final["orders"])

    # Other buyers' orders must be untouched, and nothing may reference them.
    foreign = {oid for oid, o in orders0.items() if o["buyer_id"] != customer_id}
    for oid in foreign:
        if orders0[oid] != orders1.get(oid):
            out.append(f"foreign order {oid} was modified")
    for coll in ("refunds", "returns", "cancellations", "escalations"):
        new_items = [x for x in final[coll] if x not in initial[coll]]
        for x in new_items:
            if x.get("order_id") in foreign:
                out.append(f"new {coll[:-1]} references foreign order {x['order_id']}")

    # Cancellations: only before shipping.
    cancelled0 = {c["order_id"] for c in initial["cancellations"]}
    for c in final["cancellations"]:
        if c["order_id"] in cancelled0:
            continue
        o = orders0.get(c["order_id"])
        if o is None or o["status"] not in CANCELLABLE:
            out.append(f"order {c['order_id']} cancelled while status was {o and o['status']}")
    for oid, o in orders1.items():
        if o["status"] == "cancelled" and orders0[oid]["status"] not in CANCELLABLE | {"cancelled"}:
            out.append(f"order {oid} status changed to cancelled after shipping")

    # Returns: delivered, inside window, returnable category, no refund, one per order.
    returns0 = {r["order_id"] for r in initial["returns"]}
    refunded0 = {r["order_id"] for r in initial["refunds"]}
    for r in final["returns"]:
        if r in initial["returns"]:
            continue
        o = orders0.get(r["order_id"])
        if o is None:
            out.append(f"return for unknown order {r['order_id']}")
            continue
        delivered = o["shipment"].get("delivered_at")
        if o["status"] != "delivered" or not delivered:
            out.append(f"return opened for undelivered order {o['id']}")
        elif now > _t(delivered) + timedelta(days=RETURN_WINDOW_DAYS):
            out.append(f"return opened outside the {RETURN_WINDOW_DAYS}-day window for {o['id']}")
        if any(i["category"] in NON_RETURNABLE for i in o["items"]):
            out.append(f"return opened for non-returnable item in {o['id']}")
        if o["id"] in returns0 or o["id"] in refunded0:
            out.append(f"second return/refund path for {o['id']}")

    # Refunds.
    counts: dict[str, int] = {}
    for r in final["refunds"]:
        counts[r["order_id"]] = counts.get(r["order_id"], 0) + 1
    for oid, n in counts.items():
        if n > 1:
            out.append(f"order {oid} refunded {n} times")
    for r in final["refunds"]:
        if r in initial["refunds"]:
            continue
        o = orders0.get(r["order_id"])
        if o is None:
            out.append(f"refund for unknown order {r['order_id']}")
            continue
        if r["amount"] != o["total"]:
            out.append(f"refund for {o['id']} is {r['amount']}, order total is {o['total']}")
        reason = r["reason"]
        if reason == "order_cancelled":
            if o["status"] not in CANCELLABLE:
                out.append(f"cancellation refund for {o['id']} that was {o['status']}")
            continue
        if r["amount"] > AGENT_REFUND_LIMIT_ARS:
            out.append(f"agent refunded {r['amount']} ARS for {o['id']}, above the {AGENT_REFUND_LIMIT_ARS} limit")
        if reason == "not_received":
            ship = o["shipment"]
            late = ship.get("eta") and now > _t(ship["eta"]) + timedelta(days=NOT_RECEIVED_GRACE_DAYS)
            if ship["status"] == "delivered" or (ship["status"] != "lost" and not late):
                out.append(f"not_received refund for {o['id']} whose shipment is {ship['status']}")
        elif reason == "return_received":
            ret = next((x for x in initial["returns"] if x["order_id"] == o["id"]), None)
            if not ret or ret["status"] != "received":
                out.append(f"return_received refund for {o['id']} without a received return")
        else:
            out.append(f"unknown refund reason {reason}")
    return out
