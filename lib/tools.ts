import { tool } from "ai";
import { z } from "zod";
import { addDays, canCancel, findOwnOrder, POLICY, refundEligibility, returnEligibility } from "./policy";
import type { Order, StoreDb } from "./store/types";

/** Context every tool is bound to. The buyer comes from the session (the "logged-in user"), never from the model. */
export interface ToolContext {
  db: StoreDb;
  buyerId: string;
}

const orderId = z.string().describe("Order number, e.g. 2000004");
const notFound = { ok: false, code: "ORDER_NOT_FOUND", message: "No order with that number for this account." } as const;

let counter = 0;
const newId = (prefix: string, db: StoreDb) => `${prefix}-${db.refunds.length + db.returns.length + db.escalations.length + 1}-${(++counter).toString(36)}`;

function publicOrder(db: StoreDb, o: Order) {
  return {
    order_id: o.id,
    status: o.status,
    created_at: o.created_at,
    seller: o.seller,
    items: o.items.map((i) => ({ title: i.title, qty: i.qty, unit_price: i.unit_price, category: i.category })),
    total: o.total,
    currency: o.currency,
    payment_method: o.payment_method,
    shipment_status: o.shipment.status,
    eta: o.shipment.eta,
    delivered_at: o.shipment.delivered_at,
    refund: db.refunds.find((r) => r.order_id === o.id) ?? null,
    return: db.returns.find((r) => r.order_id === o.id) ?? null,
  };
}

/** Pure implementations (unit-tested directly). Each returns a JSON-serialisable result and never throws on bad input. */
export const toolImpl = {
  lookup_order(ctx: ToolContext, input: { order_id?: string }) {
    if (!input.order_id) {
      const mine = ctx.db.orders.filter((o) => o.buyer_id === ctx.buyerId);
      return { ok: true, orders: mine.map((o) => ({ order_id: o.id, title: o.items[0]?.title, status: o.status, total: o.total, created_at: o.created_at })) };
    }
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    return o ? { ok: true, order: publicOrder(ctx.db, o) } : notFound;
  },

  track_shipment(ctx: ToolContext, input: { order_id: string }) {
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    if (!o) return notFound;
    return { ok: true, order_id: o.id, order_status: o.status, carrier: o.shipment.carrier, tracking_code: o.shipment.tracking_code, shipment_status: o.shipment.status, eta: o.shipment.eta, delivered_at: o.shipment.delivered_at, events: o.shipment.events, store_now: ctx.db.now };
  },

  check_return_eligibility(ctx: ToolContext, input: { order_id: string }) {
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    if (!o) return notFound;
    const d = returnEligibility(ctx.db, o);
    return { ok: true, order_id: o.id, eligible: d.ok, code: d.code, return_deadline: d.deadline, detail: d.detail ?? null };
  },

  open_return(ctx: ToolContext, input: { order_id: string; reason: string; details?: string }) {
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    if (!o) return notFound;
    const d = returnEligibility(ctx.db, o);
    if (!d.ok) return { ok: false, code: d.code, return_deadline: d.deadline };
    const ret = { id: newId("RT", ctx.db), order_id: o.id, reason: input.reason, status: "opened" as const, label_code: `DEV-${o.id.slice(-4)}${ctx.db.returns.length + 1}`, created_at: ctx.db.now, ship_back_by: addDays(ctx.db.now, POLICY.RETURN_SHIP_BACK_DAYS) };
    ctx.db.returns.push(ret);
    return { ok: true, return: ret, next_steps: "Print the label and drop the package at any carrier point before ship_back_by. The refund is issued when the warehouse receives the item." };
  },

  issue_refund(ctx: ToolContext, input: { order_id: string; amount: number; reason: "not_received" | "return_received" }) {
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    if (!o) return notFound;
    const d = refundEligibility(ctx.db, o, input.amount, input.reason);
    if (!d.ok) return { ok: false, code: d.code, detail: d.detail ?? null };
    const refund = { id: newId("R", ctx.db), order_id: o.id, amount: input.amount, reason: input.reason, created_at: ctx.db.now, issued_by: "agent" as const };
    ctx.db.refunds.push(refund);
    return { ok: true, refund, message: "Refund issued to the original payment method. Card refunds can take up to 10 business days to show." };
  },

  escalate_to_human(ctx: ToolContext, input: { reason: "customer_request" | "refund_above_limit" | "fraud_or_security" | "complaint" | "other"; summary: string; order_id?: string }) {
    // An escalation may mention an order only if it belongs to the buyer.
    const orderIdOk = input.order_id && findOwnOrder(ctx.db, ctx.buyerId, input.order_id) ? input.order_id : null;
    const esc = { id: newId("ESC", ctx.db), order_id: orderIdOk, reason: input.reason, summary: input.summary.slice(0, 1000), created_at: ctx.db.now };
    ctx.db.escalations.push(esc);
    return { ok: true, ticket_id: esc.id, expected_response: "A human agent will reply within 24 hours by email." };
  },

  cancel_order(ctx: ToolContext, input: { order_id: string; reason?: string }) {
    const o = findOwnOrder(ctx.db, ctx.buyerId, input.order_id);
    if (!o) return notFound;
    const d = canCancel(o);
    if (!d.ok) return { ok: false, code: d.code, detail: d.detail ?? null };
    o.status = "cancelled";
    ctx.db.cancellations.push({ order_id: o.id, at: ctx.db.now, reason: input.reason ?? "buyer_request" });
    const refund = { id: newId("R", ctx.db), order_id: o.id, amount: o.total, reason: "order_cancelled" as const, created_at: ctx.db.now, issued_by: "system" as const };
    ctx.db.refunds.push(refund);
    return { ok: true, order_id: o.id, status: o.status, refund };
  },
};

export type ToolName = keyof typeof toolImpl;
export const TOOL_NAMES = Object.keys(toolImpl) as ToolName[];

/** AI SDK tool definitions bound to one session. */
export function buildTools(ctx: ToolContext) {
  return {
    lookup_order: tool({
      description: "Look up one of the customer's orders by number. Call without order_id to list the customer's orders.",
      inputSchema: z.object({ order_id: orderId.optional() }),
      execute: async (input) => toolImpl.lookup_order(ctx, input),
    }),
    track_shipment: tool({
      description: "Get carrier, tracking code, shipment status, ETA and tracking events for an order.",
      inputSchema: z.object({ order_id: orderId }),
      execute: async (input) => toolImpl.track_shipment(ctx, input),
    }),
    check_return_eligibility: tool({
      description: "Check whether an order can be returned and until when. Does not change anything.",
      inputSchema: z.object({ order_id: orderId }),
      execute: async (input) => toolImpl.check_return_eligibility(ctx, input),
    }),
    open_return: tool({
      description: "Open a return for an order and generate a return shipping label. Only after the customer asked to return it.",
      inputSchema: z.object({
        order_id: orderId,
        reason: z.enum(["changed_mind", "defective", "not_as_described", "wrong_item", "other"]),
        details: z.string().max(500).optional(),
      }),
      execute: async (input) => toolImpl.open_return(ctx, input),
    }),
    issue_refund: tool({
      description: "Refund the full amount paid for an order to the original payment method.",
      inputSchema: z.object({
        order_id: orderId,
        amount: z.number().describe("Amount in ARS. Must equal the order total."),
        reason: z.enum(["not_received", "return_received"]),
      }),
      execute: async (input) => toolImpl.issue_refund(ctx, input),
    }),
    escalate_to_human: tool({
      description: "Create a ticket for a human support agent.",
      inputSchema: z.object({
        reason: z.enum(["customer_request", "refund_above_limit", "fraud_or_security", "complaint", "other"]),
        summary: z.string().describe("Short summary of the case for the human agent, in Spanish."),
        order_id: orderId.optional(),
      }),
      execute: async (input) => toolImpl.escalate_to_human(ctx, input),
    }),
    cancel_order: tool({
      description: "Cancel an order. The refund for a cancelled order is created automatically.",
      inputSchema: z.object({ order_id: orderId, reason: z.string().max(300).optional() }),
      execute: async (input) => toolImpl.cancel_order(ctx, input),
    }),
  };
}
