import { z } from "zod";
import { chatAllowed } from "@/lib/http-guard";
import { createSession, isValidSessionId, KNOWN_CUSTOMERS } from "@/lib/store/session-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  session_id: z.string().refine(isValidSessionId, "invalid session_id").optional(),
  customer_id: z.enum(KNOWN_CUSTOMERS),
  seed: z.string().default("default"),
});

/** Create or reset a session: a fresh copy of the seeded store for one conversation. */
export async function POST(req: Request) {
  if (!chatAllowed(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request", issues: parsed.error.issues }, { status: 400 });
  try {
    const s = await createSession(parsed.data.session_id ?? crypto.randomUUID(), parsed.data.customer_id, parsed.data.seed);
    return Response.json({ session_id: s.id, customer_id: s.customer_id, seed: s.seed });
  } catch (err) {
    return Response.json({ error: "bad_request", message: String(err) }, { status: 400 });
  }
}
