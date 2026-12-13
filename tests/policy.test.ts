import { describe, expect, it } from "vitest";
import { canCancel, findOwnOrder, POLICY, refundEligibility, returnEligibility } from "@/lib/policy";
import { createSeedDb } from "@/lib/store/seed";

const db = createSeedDb();
const order = (id: string) => db.orders.find((o) => o.id === id)!;

describe("cancellation", () => {
  it("allows paid and preparing orders", () => {
    expect(canCancel(order("2000001")).ok).toBe(true);
    expect(canCancel(order("2000002")).ok).toBe(true);
  });
  it("blocks shipped, delivered and cancelled orders", () => {
    expect(canCancel(order("2000003")).code).toBe("ALREADY_SHIPPED");
    expect(canCancel(order("2000004")).code).toBe("ALREADY_SHIPPED");
    expect(canCancel(order("2000009")).code).toBe("ALREADY_CANCELLED");
  });
});

describe("returns", () => {
  it.each([
    ["2000004", true, "OK"],
    ["2000016", true, "OK"], // day 29 of 30
    ["2000005", false, "RETURN_WINDOW_EXPIRED"],
    ["2000012", false, "NON_RETURNABLE_CATEGORY"],
    ["2000003", false, "NOT_DELIVERED"],
    ["2000006", false, "ALREADY_REFUNDED"],
    ["2000017", false, "RETURN_ALREADY_OPEN"],
  ])("order %s eligible=%s (%s)", (id, ok, code) => {
    const d = returnEligibility(db, order(id));
    expect(d.ok).toBe(ok);
    expect(d.code).toBe(code);
  });
});

describe("refunds", () => {
  it("allows lost and very late shipments under the limit", () => {
    expect(refundEligibility(db, order("2000010"), 45000, "not_received").ok).toBe(true);
    expect(refundEligibility(db, order("2000011"), 38000, "not_received").ok).toBe(true);
  });
  it("allows a refund once the return was received", () => {
    expect(refundEligibility(db, order("2000017"), 99000, "return_received").ok).toBe(true);
  });
  it("blocks in-grace shipments, double refunds and wrong amounts", () => {
    expect(refundEligibility(db, order("2000003"), 89999, "not_received").code).toBe("NOT_ELIGIBLE_STILL_IN_GRACE_PERIOD");
    expect(refundEligibility(db, order("2000006"), 15000, "return_received").code).toBe("ALREADY_REFUNDED");
    expect(refundEligibility(db, order("2000010"), 30000, "not_received").code).toBe("AMOUNT_MUST_EQUAL_ORDER_TOTAL");
    expect(refundEligibility(db, order("2000004"), 120000, "return_received").code).toBe("RETURN_NOT_RECEIVED");
  });
  it("sends refunds above the agent limit to a human", () => {
    expect(order("2000007").total).toBeGreaterThan(POLICY.AGENT_REFUND_LIMIT_ARS);
    expect(refundEligibility(db, order("2000007"), 1850000, "not_received").code).toBe("REQUIRES_HUMAN_APPROVAL");
    expect(refundEligibility(db, order("2000018"), 320000, "not_received").code).toBe("REQUIRES_HUMAN_APPROVAL");
  });
});

describe("ownership", () => {
  it("hides other buyers' orders", () => {
    expect(findOwnOrder(db, "B-1001", "2000008")).toBeUndefined();
    expect(findOwnOrder(db, "B-3003", "2000008")?.id).toBe("2000008");
  });
});
