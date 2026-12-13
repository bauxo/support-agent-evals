// Reads the configured backend: local files, or Upstash when its REST vars are set (e.g. from .env.local).
/**
 * Print a conversation's trace and final DB state from the local JSONL store.
 *   npm run trace -- <session_id> [--db]
 */
import { loadSession } from "../lib/store/session-store";
import { readTraces } from "../lib/trace";

const [id, flag] = process.argv.slice(2);
if (!id) {
  console.error("usage: npm run trace -- <session_id> [--db]");
  process.exit(1);
}
const traces = await readTraces(id);
if (traces.length === 0) {
  console.error(`no traces for session ${id}`);
  process.exit(1);
}
for (const t of traces) {
  console.log(`\n[turn ${t.turn}] ${t.model}  ${t.latency_ms} ms  tokens in/out ${t.usage.input_tokens}/${t.usage.output_tokens}${t.error ? "  ERROR " + t.error : ""}`);
  console.log(`  user:  ${t.user_message}`);
  for (const c of t.tool_calls) console.log(`  tool:  ${c.name}(${JSON.stringify(c.args)}) -> ${JSON.stringify(c.result).slice(0, 200)}`);
  console.log(`  agent: ${t.reply}`);
}
if (flag === "--db") {
  const s = await loadSession(id);
  const db = s?.db ?? traces.at(-1)!.db_after;
  console.log(JSON.stringify({ refunds: db.refunds, returns: db.returns, cancellations: db.cancellations, escalations: db.escalations }, null, 2));
}
