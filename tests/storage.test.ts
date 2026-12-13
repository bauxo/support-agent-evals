import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { FileStorage, getStorage, RedisStorage, redisCredentials, sessionKey, traceKey, type RedisLike } from "@/lib/storage";
import { createSeedDb } from "@/lib/store/seed";
import type { Session } from "@/lib/store/session-store";
import type { TurnTrace } from "@/lib/trace";

/** In-memory stand-in for Upstash: stores JSON strings, supports NX/XX SET, lists, TTL bookkeeping and the CAS script's logic. */
class FakeRedis implements RedisLike {
  data = new Map<string, string>();
  lists = new Map<string, string[]>();
  ttl = new Map<string, number>();
  async get<T>(key: string) {
    return (this.data.get(key) ?? null) as T | null;
  }
  async set(key: string, value: unknown, opts: { ex: number; nx?: true; xx?: true }) {
    if (opts.nx && this.data.has(key)) return null;
    if (opts.xx && !this.data.has(key)) return null;
    this.data.set(key, typeof value === "string" ? value : JSON.stringify(value));
    this.ttl.set(key, opts.ex);
    return "OK";
  }
  async del(...keys: string[]) {
    let n = 0;
    for (const k of keys) n += (this.data.delete(k) ? 1 : 0) + (this.lists.delete(k) ? 1 : 0);
    return n;
  }
  async rpush(key: string, ...values: string[]) {
    const l = this.lists.get(key) ?? [];
    l.push(...values);
    this.lists.set(key, l);
    return l.length;
  }
  async lrange<T>(key: string) {
    return [...(this.lists.get(key) ?? [])] as T[];
  }
  async expire(key: string, seconds: number) {
    this.ttl.set(key, seconds);
    return 1;
  }
  async eval(_script: string, keys: string[], args: (string | number)[]) {
    const [value, expected, ttl] = args.map(String);
    const cur = this.data.get(keys[0]);
    if (expected === "absent") {
      if (cur !== undefined) return 0;
    } else {
      if (cur === undefined) return 0;
      if (String(JSON.parse(cur).turns) !== expected) return 0;
    }
    this.data.set(keys[0], value);
    this.ttl.set(keys[0], Number(ttl));
    return 1;
  }
}

const session = (id: string, turns = 0): Session => {
  const db = createSeedDb();
  return { id, customer_id: "B-1001", seed: "default", created_at: "2026-12-13T00:00:00.000Z", turns, history: [], initial_db: db, db };
};
const trace = (id: string, turn: number): TurnTrace =>
  ({ trace_version: 1, session_id: id, turn, customer_id: "B-1001", seed: "default", model: "mock", started_at: "", latency_ms: 1, user_message: "u", reply: "r", finish_reason: "stop", steps: [], tool_calls: [], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }, db_after: createSeedDb(), error: null }) as TurnTrace;

describe("Upstash adapter (fake Redis)", () => {
  let redis: FakeRedis;
  let store: RedisStorage;
  beforeEach(() => {
    redis = new FakeRedis();
    store = new RedisStorage(redis, 604800);
  });

  it("creates, loads and round-trips a session under the pm:session key", async () => {
    expect(await store.saveSession(session("s1"), null)).toBe(true);
    expect(redis.data.has("pm:session:s1")).toBe(true);
    expect(redis.ttl.get("pm:session:s1")).toBe(604800);
    const loaded = await store.loadSession("s1");
    expect(loaded?.customer_id).toBe("B-1001");
    expect(loaded?.db.orders.length).toBe(createSeedDb().orders.length);
  });

  it("refuses to create a session that already exists", async () => {
    await store.saveSession(session("s1"), null);
    expect(await store.saveSession(session("s1"), null)).toBe(false);
  });

  it("compare-and-set: a save based on a stale turn count loses", async () => {
    await store.saveSession(session("s1"), null);
    expect(await store.saveSession(session("s1", 1), 0)).toBe(true);
    // a concurrent request that also loaded turns = 0 must not overwrite turn 1
    expect(await store.saveSession(session("s1", 1), 0)).toBe(false);
    expect((await store.loadSession("s1"))?.turns).toBe(1);
    expect(await store.saveSession(session("ghost", 1), 0)).toBe(false);
  });

  it("keeps traces per session in order, with a TTL", async () => {
    await store.appendTrace(trace("s1", 2));
    await store.appendTrace(trace("s1", 1));
    await store.appendTrace(trace("other", 1));
    expect((await store.readTraces("s1")).map((t) => t.turn)).toEqual([1, 2]);
    expect(redis.ttl.get(traceKey("s1"))).toBe(604800);
    expect(await store.readTraces("nobody")).toEqual([]);
  });

  it("delete removes session and traces", async () => {
    await store.saveSession(session("s1"), null);
    await store.appendTrace(trace("s1", 1));
    await store.deleteSession("s1");
    expect(await store.loadSession("s1")).toBeNull();
    expect(await store.readTraces("s1")).toEqual([]);
  });

  it("rejects unsafe session ids before building a key", () => {
    expect(() => sessionKey("../x")).toThrow();
    expect(() => traceKey("a b")).toThrow();
  });
});

describe("file adapter", () => {
  it("applies the same compare-and-set rules", async () => {
    process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sae-store-"));
    const store = new FileStorage();
    expect(await store.saveSession(session("f1"), null)).toBe(true);
    expect(await store.saveSession(session("f1"), null)).toBe(false);
    expect(await store.saveSession(session("f1", 1), 0)).toBe(true);
    expect(await store.saveSession(session("f1", 1), 0)).toBe(false);
    await store.appendTrace(trace("f1", 1));
    expect(await store.readTraces("f1")).toHaveLength(1);
  });
});

describe("backend selection", () => {
  it("uses Upstash for both env naming schemes, files otherwise", () => {
    expect(redisCredentials({})).toBeNull();
    expect(redisCredentials({ UPSTASH_REDIS_REST_URL: "u", UPSTASH_REDIS_REST_TOKEN: "t" })).toEqual({ url: "u", token: "t" });
    expect(redisCredentials({ KV_REST_API_URL: "k", KV_REST_API_TOKEN: "kt" })).toEqual({ url: "k", token: "kt" });
    expect(redisCredentials({ UPSTASH_REDIS_REST_URL: "u" })).toBeNull();
  });

  it("getStorage falls back to files without credentials", () => {
    const saved = { ...process.env };
    for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) delete process.env[k];
    expect(getStorage().kind).toBe("file");
    process.env = saved;
  });
});

describe("concurrent turns of one session", () => {
  it("the second concurrent turn gets a conflict instead of overwriting the first", async () => {
    process.env.MOCK_LLM = "1";
    process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sae-race-"));
    const { runTurn } = await import("@/lib/agent");
    const { ConcurrentWriteError } = await import("@/lib/storage");
    await runTurn({ sessionId: "race", customerId: "B-1001", message: "hola" });
    const results = await Promise.allSettled([
      runTurn({ sessionId: "race", customerId: "B-1001", message: "quiero cancelar el pedido 2000001" }),
      runTurn({ sessionId: "race", customerId: "B-1001", message: "quiero cancelar el pedido 2000002" }),
    ]);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConcurrentWriteError);
    const { loadSession } = await import("@/lib/store/session-store");
    expect((await loadSession("race"))?.turns).toBe(2);
  });
});
