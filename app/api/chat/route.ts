import { z } from "zod";
import { AgentInputError, runTurn } from "@/lib/agent";
import { ConcurrentWriteError } from "@/lib/storage";
import { chatAllowed } from "@/lib/http-guard";
import { isValidSessionId, KNOWN_CUSTOMERS } from "@/lib/store/session-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  session_id: z.string().refine(isValidSessionId, "invalid session_id").optional(),
  message: z.string().min(1),
  customer_id: z.enum(KNOWN_CUSTOMERS).optional(),
  seed: z.string().optional(),
});

export async function POST(req: Request) {
  if (!chatAllowed(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request", issues: parsed.error.issues }, { status: 400 });
  const { session_id = crypto.randomUUID(), message, customer_id, seed } = parsed.data;
  try {
    return Response.json(await runTurn({ sessionId: session_id, message, customerId: customer_id, seed }));
  } catch (err) {
    if (err instanceof ConcurrentWriteError) return Response.json({ error: "conflict", message: err.message }, { status: 409 });
    if (err instanceof AgentInputError) return Response.json({ error: "bad_request", message: err.message }, { status: 400 });
    console.error("chat turn failed", err);
    return Response.json({ error: "agent_error", message: "The agent failed to answer. The failure was logged in the trace." }, { status: 502 });
  }
}
