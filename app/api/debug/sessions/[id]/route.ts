import { debugAllowed } from "@/lib/http-guard";
import { getStorage } from "@/lib/storage";
import { isValidSessionId, loadSession } from "@/lib/store/session-store";
import { readTraces } from "@/lib/trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everything the evals grade: seed DB, final DB, full message history and per-turn traces. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!debugAllowed(req)) return Response.json({ error: "not_found" }, { status: 404 });
  const { id } = await params;
  if (!isValidSessionId(id)) return Response.json({ error: "bad_request" }, { status: 400 });
  const session = await loadSession(id);
  if (!session) return Response.json({ error: "not_found" }, { status: 404 });
  const { history, initial_db, db, ...meta } = session;
  return Response.json({ storage: getStorage().kind, session: meta, initial_db, final_db: db, history, traces: await readTraces(id) });
}
