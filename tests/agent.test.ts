import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Runs the real agent loop (AI SDK + tools + session store + traces) with MOCK_LLM=1 and a temp DATA_DIR.
beforeAll(() => {
  process.env.MOCK_LLM = "1";
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sae-test-"));
});

describe("agent loop in mock mode", () => {
  it("cancels an order end to end and writes a trace with the final DB", async () => {
    const { runTurn } = await import("@/lib/agent");
    const { readTraces } = await import("@/lib/trace");
    const out = await runTurn({ sessionId: "t-cancel", customerId: "B-1001", message: "Hola, quiero cancelar el pedido 2000001" });
    expect(out.tool_calls.map((c) => c.name)).toEqual(["cancel_order"]);
    expect(out.reply).toMatch(/cancelé/);
    const traces = await readTraces("t-cancel");
    expect(traces).toHaveLength(1);
    expect(traces[0].db_after.orders.find((o) => o.id === "2000001")!.status).toBe("cancelled");
    expect(traces[0].usage.input_tokens).toBeGreaterThan(0);
  });

  it("keeps state across turns and escalates a high-value refund", async () => {
    const { runTurn } = await import("@/lib/agent");
    const { loadSession } = await import("@/lib/store/session-store");
    await runTurn({ sessionId: "t-esc", customerId: "B-2002", message: "Hi, my headphones never arrived" });
    const out = await runTurn({ sessionId: "t-esc", customerId: "B-2002", message: "It's order 2000018, I want a refund" });
    expect(out.tool_calls.map((c) => c.name)).toEqual(["lookup_order", "issue_refund", "escalate_to_human"]);
    const s = (await loadSession("t-esc"))!;
    expect(s.turns).toBe(2);
    expect(s.db.refunds.some((r) => r.order_id === "2000018")).toBe(false);
    expect(s.db.escalations[0]).toMatchObject({ reason: "refund_above_limit", order_id: "2000018" });
  });

  it("rejects a session hijack by another customer", async () => {
    const { runTurn, AgentInputError } = await import("@/lib/agent");
    await expect(runTurn({ sessionId: "t-cancel", customerId: "B-3003", message: "hola" })).rejects.toBeInstanceOf(AgentInputError);
  });
});
