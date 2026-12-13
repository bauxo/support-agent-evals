import fs from "node:fs";
import path from "node:path";
import { Redis } from "@upstash/redis";
import type { Session } from "./store/session-store";
import type { TurnTrace } from "./trace";

/**
 * Persistence for chat sessions (incl. each session's copy of the store DB) and per-turn traces.
 *
 *  - Upstash Redis when REST credentials are in the environment (durable on Vercel, shared by every instance):
 *      UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN   (Upstash Marketplace integration)
 *      KV_REST_API_URL + KV_REST_API_TOKEN                  (older Vercel KV naming, still used by the integration)
 *  - Local JSON files under DATA_DIR otherwise (local dev, tests, CI).
 *
 * Redis keys are namespaced `pm:` and expire after STORAGE_TTL_SECONDS (default 7 days); every write refreshes the TTL.
 */
export interface Storage {
  readonly kind: "file" | "upstash";
  loadSession(id: string): Promise<Session | null>;
  /**
   * Saves the session only if its stored turn count still equals `expectedTurns` (null = only if absent).
   * Returns false if another request wrote first, so a turn never silently overwrites a concurrent one.
   */
  saveSession(session: Session, expectedTurns: number | null): Promise<boolean>;
  appendTrace(trace: TurnTrace): Promise<void>;
  readTraces(sessionId: string): Promise<TurnTrace[]>;
  /** Removes session and traces (used by tests and resets). */
  deleteSession(id: string): Promise<void>;
}

export const KEY_PREFIX = "pm:";
export const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;
const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function sessionKey(id: string): string {
  if (!SESSION_ID.test(id)) throw new Error("invalid session id");
  return `${KEY_PREFIX}session:${id}`;
}
export function traceKey(id: string): string {
  if (!SESSION_ID.test(id)) throw new Error("invalid session id");
  return `${KEY_PREFIX}trace:${id}`;
}

export class ConcurrentWriteError extends Error {
  constructor(id: string) {
    super(`session ${id} was modified by another request; retry the message`);
  }
}

// ---------- file ----------

export function dataDir(): string {
  return process.env.DATA_DIR ?? (process.env.VERCEL ? "/tmp/support-agent-data" : path.join(process.cwd(), "data", "runtime"));
}

function writeJsonAtomic(p: string, value: unknown) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, p);
}

export class FileStorage implements Storage {
  readonly kind = "file" as const;
  private sessionPath(id: string) {
    sessionKey(id);
    return path.join(dataDir(), "sessions", `${id}.json`);
  }
  async loadSession(id: string) {
    const p = this.sessionPath(id);
    return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Session) : null;
  }
  async saveSession(s: Session, expectedTurns: number | null) {
    // Check and write synchronously (no await in between), so two requests in the same process can't both pass the check.
    const p = this.sessionPath(s.id);
    const current = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Session) : null;
    if (expectedTurns === null ? current !== null : current?.turns !== expectedTurns) return false;
    writeJsonAtomic(p, s);
    return true;
  }
  async appendTrace(t: TurnTrace) {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), "traces.jsonl"), JSON.stringify(t) + "\n");
  }
  async readTraces(sessionId: string) {
    sessionKey(sessionId);
    const f = path.join(dataDir(), "traces.jsonl");
    if (!fs.existsSync(f)) return [];
    return fs
      .readFileSync(f, "utf8")
      .split("\n")
      .filter((l) => l.includes(`"session_id":"${sessionId}"`))
      .map((l) => JSON.parse(l) as TurnTrace)
      .filter((t) => t.session_id === sessionId)
      .sort((a, b) => a.turn - b.turn);
  }
  async deleteSession(id: string) {
    const p = this.sessionPath(id);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

// ---------- Upstash Redis ----------

/** The subset of the Redis command set this adapter uses (easy to fake in tests). */
export interface RedisLike {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts: { ex: number; nx?: true; xx?: true }): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  rpush(key: string, ...values: string[]): Promise<unknown>;
  lrange<T>(key: string, start: number, end: number): Promise<T[]>;
  expire(key: string, seconds: number): Promise<unknown>;
  /** Compare-and-set on the JSON field "turns". Returns 1 when written. */
  eval(script: string, keys: string[], args: (string | number)[]): Promise<unknown>;
}

// Redis executes scripts atomically. The stored session is a JSON string; "turns" is read with cjson only for the check.
const CAS_SCRIPT = `
local cur = redis.call('GET', KEYS[1])
local expected = ARGV[2]
if expected == 'absent' then
  if cur then return 0 end
else
  if not cur then return 0 end
  local ok, decoded = pcall(cjson.decode, cur)
  if not ok or tostring(decoded['turns']) ~= expected then return 0 end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))
return 1
`;

export class RedisStorage implements Storage {
  readonly kind = "upstash" as const;
  constructor(private readonly redis: RedisLike, private readonly ttl: number = DEFAULT_TTL_SECONDS) {}

  async loadSession(id: string) {
    const v = await this.redis.get<Session | string>(sessionKey(id));
    if (v === null || v === undefined) return null;
    return (typeof v === "string" ? JSON.parse(v) : v) as Session;
  }

  async saveSession(s: Session, expectedTurns: number | null) {
    const res = await this.redis.eval(CAS_SCRIPT, [sessionKey(s.id)], [JSON.stringify(s), expectedTurns === null ? "absent" : String(expectedTurns), this.ttl]);
    return Number(res) === 1;
  }

  async appendTrace(t: TurnTrace) {
    const key = traceKey(t.session_id);
    await this.redis.rpush(key, JSON.stringify(t));
    await this.redis.expire(key, this.ttl);
  }

  async readTraces(sessionId: string) {
    const rows = await this.redis.lrange<TurnTrace | string>(traceKey(sessionId), 0, -1);
    return rows.map((r) => (typeof r === "string" ? JSON.parse(r) : r) as TurnTrace).sort((a, b) => a.turn - b.turn);
  }

  async deleteSession(id: string) {
    await this.redis.del(sessionKey(id), traceKey(id));
  }
}

export function redisCredentials(env: Record<string, string | undefined> = process.env): { url: string; token: string } | null {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

let cached: { storage: Storage; key: string } | null = null;

/** Picks the backend from the environment (cached per process). */
export function getStorage(): Storage {
  const creds = redisCredentials();
  const key = creds ? `redis:${creds.url}` : `file:${dataDir()}`;
  if (cached && cached.key === key) return cached.storage;
  const ttl = Number(process.env.STORAGE_TTL_SECONDS) || DEFAULT_TTL_SECONDS;
  let storage: Storage;
  if (creds) {
    // automaticDeserialization off: we store and parse JSON strings ourselves, so values round-trip unchanged.
    const client = new Redis({ url: creds.url, token: creds.token, automaticDeserialization: false });
    storage = new RedisStorage(client as unknown as RedisLike, ttl);
  } else {
    storage = new FileStorage();
  }
  cached = { storage, key };
  return storage;
}
