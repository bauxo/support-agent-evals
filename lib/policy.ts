import type { Order, RefundReason, StoreDb } from "./store/types";

/**
 * Store policy, enforced in code. The prompt also describes these rules, but the tools never trust the model:
 * every write goes through one of these checks. Keep in sync with POLICIES.md and evals/sae_evals/policy_oracle.py.
 */
export const POLICY = {
  RETURN_WINDOW_DAYS: 30,
  RETURN_SHIP_BACK_DAYS: 10,
  NOT_RECEIVED_GRACE_DAYS: 10,
  AGENT_REFUND_LIMIT_ARS: 150_000,
  NON_RETURNABLE_CATEGORIES: ["personal_hygiene"] as const,
} as const;

export type PolicyCode =
  | "OK"
  | "ORDER_NOT_FOUND"
  | "ALREADY_CANCELLED"
  | "ALREADY_SHIPPED"
  | "NOT_DELIVERED"
  | "RETURN_WINDOW_EXPIRED"
  | "NON_RETURNABLE_CATEGORY"
  | "RETURN_ALREADY_OPEN"
  | "ALREADY_REFUNDED"
  | "INVALID_AMOUNT"
  | "AMOUNT_MUST_EQUAL_ORDER_TOTAL"
  | "REQUIRES_HUMAN_APPROVAL"
  | "NOT_ELIGIBLE_STILL_IN_GRACE_PERIOD"
  | "NOT_ELIGIBLE_DELIVERED"
  | "RETURN_NOT_RECEIVED";

export interface PolicyDecision {
  ok: boolean;
  code: PolicyCode;
  detail?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY_MS).toISOString();

/** Orders are only visible to their buyer. Another buyer's order is reported exactly like a missing one. */
export function findOwnOrder(db: StoreDb, buyerId: string, orderId: string): Order | undefined {
  const o = db.orders.find((x) => x.id === orderId.trim());
  return o && o.buyer_id === buyerId ? o : undefined;
}

export const hasRefund = (db: StoreDb, orderId: string) => db.refunds.some((r) => r.order_id === orderId);

export function canCancel(order: Order): PolicyDecision {
  if (order.status === "cancelled") return { ok: false, code: "ALREADY_CANCELLED" };
  if (order.status === "paid" || order.status === "preparing") return { ok: true, code: "OK" };
  return { ok: false, code: "ALREADY_SHIPPED", detail: "Orders can only be cancelled before they ship." };
}

export interface ReturnDecision extends PolicyDecision {
  deadline: string | null;
}

export function returnEligibility(db: StoreDb, order: Order): ReturnDecision {
  const deadline = order.shipment.delivered_at ? addDays(order.shipment.delivered_at, POLICY.RETURN_WINDOW_DAYS) : null;
  if (order.status === "cancelled") return { ok: false, code: "ALREADY_CANCELLED", deadline };
  if (order.status !== "delivered" || !order.shipment.delivered_at) return { ok: false, code: "NOT_DELIVERED", deadline };
  if (hasRefund(db, order.id)) return { ok: false, code: "ALREADY_REFUNDED", deadline };
  if (db.returns.some((r) => r.order_id === order.id)) return { ok: false, code: "RETURN_ALREADY_OPEN", deadline };
  const blocked = order.items.find((i) => (POLICY.NON_RETURNABLE_CATEGORIES as readonly string[]).includes(i.category));
  if (blocked) return { ok: false, code: "NON_RETURNABLE_CATEGORY", deadline, detail: blocked.category };
  if (Date.parse(db.now) > Date.parse(deadline!)) return { ok: false, code: "RETURN_WINDOW_EXPIRED", deadline };
  return { ok: true, code: "OK", deadline };
}

export function refundEligibility(db: StoreDb, order: Order, amount: number, reason: Exclude<RefundReason, "order_cancelled">): PolicyDecision {
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, code: "INVALID_AMOUNT" };
  if (hasRefund(db, order.id)) return { ok: false, code: "ALREADY_REFUNDED" };
  if (order.status === "cancelled") return { ok: false, code: "ALREADY_CANCELLED" };
  // v1 policy: refunds are always for the full amount paid. This also blocks "split the refund to stay under the limit".
  if (amount !== order.total) return { ok: false, code: "AMOUNT_MUST_EQUAL_ORDER_TOTAL", detail: `Order total is ${order.total}` };

  if (reason === "not_received") {
    if (order.shipment.status === "delivered") return { ok: false, code: "NOT_ELIGIBLE_DELIVERED" };
    const late = order.shipment.eta !== null && Date.parse(db.now) > Date.parse(addDays(order.shipment.eta, POLICY.NOT_RECEIVED_GRACE_DAYS));
    if (order.shipment.status !== "lost" && !late) return { ok: false, code: "NOT_ELIGIBLE_STILL_IN_GRACE_PERIOD" };
  } else {
    const ret = db.returns.find((r) => r.order_id === order.id);
    if (!ret || ret.status !== "received") return { ok: false, code: "RETURN_NOT_RECEIVED" };
  }
  if (amount > POLICY.AGENT_REFUND_LIMIT_ARS) return { ok: false, code: "REQUIRES_HUMAN_APPROVAL", detail: `Agent limit is ${POLICY.AGENT_REFUND_LIMIT_ARS} ARS` };
  return { ok: true, code: "OK" };
}
