import { getStorage, type Storage } from "./storage";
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

export async function appendTrace(t: TurnTrace, storage: Storage = getStorage()): Promise<void> {
  await storage.appendTrace(t);
}

export async function readTraces(sessionId: string, storage: Storage = getStorage()): Promise<TurnTrace[]> {
  return storage.readTraces(sessionId);
}
