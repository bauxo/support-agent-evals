import fs from "node:fs";
import path from "node:path";
import type { ModelMessage } from "ai";
import { createSeedDb } from "./seed";
import type { StoreDb } from "./types";

/**
 * One chat session = one isolated copy of the store DB + the server-side message history.
 * Stored as JSON files under DATA_DIR so that the Next.js dev server, `next start` and the eval scripts all see the same state.
 * On Vercel only /tmp is writable and it is per-instance: fine for a demo, not durable (see DESIGN.md, "Known limits").
 */
export interface Session {
  id: string;
  customer_id: string;
  seed: string;
  created_at: string;
  turns: number;
  history: ModelMessage[];
  initial_db: StoreDb;
  db: StoreDb;
}

export const KNOWN_CUSTOMERS = ["B-1001", "B-2002", "B-3003"] as const;
const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function dataDir(): string {
  return process.env.DATA_DIR ?? (process.env.VERCEL ? "/tmp/support-agent-data" : path.join(process.cwd(), "data", "runtime"));
}

export function isValidSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

function sessionPath(id: string): string {
  if (!isValidSessionId(id)) throw new Error("invalid session id");
  return path.join(dataDir(), "sessions", `${id}.json`);
}

export function loadSession(id: string): Session | null {
  const p = sessionPath(id);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as Session;
}

export function saveSession(s: Session): void {
  const p = sessionPath(s.id);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, p);
}

/** Creates (or resets) a session from a seed. Idempotent for the same arguments. */
export function createSession(id: string, customerId: string, seed = "default"): Session {
  if (!(KNOWN_CUSTOMERS as readonly string[]).includes(customerId)) throw new Error(`unknown customer ${customerId}`);
  const db = createSeedDb(seed);
  const s: Session = { id, customer_id: customerId, seed, created_at: new Date().toISOString(), turns: 0, history: [], initial_db: structuredClone(db), db };
  saveSession(s);
  return s;
}
