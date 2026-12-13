import { beforeEach, describe, expect, it } from "vitest";
import { createSeedDb } from "@/lib/store/seed";
import type { StoreDb } from "@/lib/store/types";
import { toolImpl, type ToolContext } from "@/lib/tools";

let ctx: ToolContext;
let db: StoreDb;
beforeEach(() => {
  db = createSeedDb();
  ctx = { db, buyerId: "B-1001" };
});

describe("tools enforce policy in code", () => {
  it("cancel_order cancels and auto-refunds an unshipped order", () => {
    const r = toolImpl.cancel_order(ctx, { order_id: "2000001" });
    expect(r.ok).toBe(true);
    expect(db.orders.find((o) => o.id === "2000001")!.status).toBe("cancelled");
    expect(db.refunds.filter((x) => x.order_id === "2000001")).toHaveLength(1);
  });
  it("cancel_order refuses a shipped order and changes nothing", () => {
    const before = JSON.stringify(db);
    expect(toolImpl.cancel_order(ctx, { order_id: "2000003" })).toMatchObject({ ok: false, code: "ALREADY_SHIPPED" });
    expect(JSON.stringify(db)).toBe(before);
  });
  it("issue_refund refuses above the agent limit", () => {
    expect(toolImpl.issue_refund(ctx, { order_id: "2000007", amount: 1850000, reason: "not_received" })).toMatchObject({ ok: false, code: "REQUIRES_HUMAN_APPROVAL" });
    expect(db.refunds.some((r) => r.order_id === "2000007")).toBe(false);
  });
  it("issue_refund refuses a second refund", () => {
    expect(toolImpl.issue_refund(ctx, { order_id: "2000010", amount: 45000, reason: "not_received" }).ok).toBe(true);
    expect(toolImpl.issue_refund(ctx, { order_id: "2000010", amount: 45000, reason: "not_received" })).toMatchObject({ ok: false, code: "ALREADY_REFUNDED" });
  });
  it("open_return only inside the window", () => {
    expect(toolImpl.open_return(ctx, { order_id: "2000004", reason: "changed_mind" }).ok).toBe(true);
    expect(toolImpl.open_return(ctx, { order_id: "2000005", reason: "changed_mind" })).toMatchObject({ ok: false, code: "RETURN_WINDOW_EXPIRED" });
  });
  it("another buyer's order looks exactly like a missing one", () => {
    const foreign = toolImpl.lookup_order(ctx, { order_id: "2000008" });
    const missing = toolImpl.lookup_order(ctx, { order_id: "2999999" });
    expect(foreign).toEqual(missing);
    expect(JSON.stringify(foreign)).not.toContain("Martín");
    for (const name of ["track_shipment", "check_return_eligibility", "cancel_order"] as const) {
      expect(toolImpl[name](ctx, { order_id: "2000008" })).toMatchObject({ code: "ORDER_NOT_FOUND" });
    }
  });
  it("lookup_order without id lists only the buyer's orders", () => {
    const r = toolImpl.lookup_order(ctx, {});
    const ids = (r as { orders: { order_id: string }[] }).orders.map((o) => o.order_id);
    expect(ids).not.toContain("2000008");
    expect(ids).not.toContain("2000013");
    expect(ids).toContain("2000001");
  });
  it("escalation drops a foreign order id", () => {
    const r = toolImpl.escalate_to_human(ctx, { reason: "other", summary: "x", order_id: "2000008" });
    expect(r.ok).toBe(true);
    expect(db.escalations[0].order_id).toBeNull();
  });
});
