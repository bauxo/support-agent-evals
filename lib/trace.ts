import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./store/session-store";
import type { StoreDb } from "./store/types";

/** One line of data/runtime/traces.jsonl = one agent turn. A conversation is all lines with the same session_id. */
export interface TurnTrace {
  trace_version: 1;
  session_id: string;
  turn: number;
  customer_id: string;
  seed: string;
  model: string;
  started_at: string;
  latency_ms: number;
  user_message: string;
  reply: string | null;
  finish_reason: string | null;
  steps: {
    step: number;
    text: string;
    finish_reason: string;
    tool_calls: { id: string; name: string; args: unknown }[];
    tool_results: { id: string; name: string; result: unknown }[];
    usage: { input_tokens: number | null; output_tokens: number | null };
  }[];
  /** Flattened tool calls of the turn, in call order, with their results. */
  tool_calls: { step: number; name: string; args: unknown; result: unknown }[];
  usage: { input_tokens: number | null; output_tokens: number | null; total_tokens: number | null };
  db_after: StoreDb;
  error: string | null;
}

const tracesFile = () => path.join(dataDir(), "traces.jsonl");

export function appendTrace(t: TurnTrace): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.appendFileSync(tracesFile(), JSON.stringify(t) + "\n");
}

export function readTraces(sessionId: string): TurnTrace[] {
  const f = tracesFile();
  if (!fs.existsSync(f)) return [];
  return fs
    .readFileSync(f, "utf8")
    .split("\n")
    .filter((l) => l.includes(`"session_id":"${sessionId}"`))
    .map((l) => JSON.parse(l) as TurnTrace)
    .filter((t) => t.session_id === sessionId)
    .sort((a, b) => a.turn - b.turn);
}
