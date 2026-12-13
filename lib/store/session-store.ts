import { getStorage, type Storage } from "../storage";
import type { ModelMessage } from "ai";
import { createSeedDb } from "./seed";
import type { StoreDb } from "./types";

/**
 * One chat session = one isolated copy of the store DB + the server-side message history.
 * Persisted through lib/storage.ts: Upstash Redis when configured (Vercel), JSON files under DATA_DIR otherwise.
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

export function isValidSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

export async function loadSession(id: string, storage: Storage = getStorage()): Promise<Session | null> {
  if (!isValidSessionId(id)) return null;
  return storage.loadSession(id);
}

/** Saves only if the stored turn count still equals `expectedTurns` (null = create only if absent). */
export async function saveSession(s: Session, expectedTurns: number | null, storage: Storage = getStorage()): Promise<boolean> {
  return storage.saveSession(s, expectedTurns);
}

export function newSession(id: string, customerId: string, seed = "default"): Session {
  if (!(KNOWN_CUSTOMERS as readonly string[]).includes(customerId)) throw new Error(`unknown customer ${customerId}`);
  if (!isValidSessionId(id)) throw new Error("invalid session id");
  const db = createSeedDb(seed);
  return { id, customer_id: customerId, seed, created_at: new Date().toISOString(), turns: 0, history: [], initial_db: structuredClone(db), db };
}

/** Creates or resets a session from a seed, overwriting any previous state of that id. */
export async function createSession(id: string, customerId: string, seed = "default", storage: Storage = getStorage()): Promise<Session> {
  const s = newSession(id, customerId, seed);
  await storage.deleteSession(id);
  if (!(await storage.saveSession(s, null))) throw new Error(`could not create session ${id}`);
  return s;
}
