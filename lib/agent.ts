import { generateText, isStepCount, type ModelMessage } from "ai";
import { getAgentModel } from "./model";
import { systemPrompt } from "./prompt";
import { ConcurrentWriteError, getStorage, type Storage } from "./storage";
import { loadSession, newSession, saveSession } from "./store/session-store";
import { buildTools } from "./tools";
import { appendTrace, type TurnTrace } from "./trace";

export const LIMITS = { MAX_MESSAGE_CHARS: 2000, MAX_TURNS_PER_SESSION: 30, MAX_STEPS_PER_TURN: 8, MAX_OUTPUT_TOKENS: 1024 } as const;

export class AgentInputError extends Error {}

export interface TurnInput {
  sessionId: string;
  message: string;
  customerId?: string;
  seed?: string;
}

export interface TurnOutput {
  session_id: string;
  turn: number;
  reply: string;
  tool_calls: TurnTrace["tool_calls"];
  usage: TurnTrace["usage"];
  latency_ms: number;
  model: string;
}

export async function runTurn(input: TurnInput, storage: Storage = getStorage()): Promise<TurnOutput> {
  const message = input.message.trim();
  if (!message) throw new AgentInputError("empty message");
  if (message.length > LIMITS.MAX_MESSAGE_CHARS) throw new AgentInputError(`message longer than ${LIMITS.MAX_MESSAGE_CHARS} chars`);

  // loadedTurns = null marks a session that does not exist yet; every save is conditional on it (compare-and-set).
  let session = await loadSession(input.sessionId, storage);
  const loadedTurns: number | null = session ? session.turns : null;
  if (!session) session = newSession(input.sessionId, input.customerId ?? "B-1001", input.seed ?? "default");
  if (input.customerId && input.customerId !== session.customer_id) throw new AgentInputError("session belongs to another customer");
  if (session.turns >= LIMITS.MAX_TURNS_PER_SESSION) throw new AgentInputError("turn limit reached for this session");

  const buyer = session.db.buyers.find((b) => b.id === session.customer_id)!;
  const { model, label } = getAgentModel();
  const userMsg: ModelMessage = { role: "user", content: message };
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const turn = session.turns + 1;
  const base = { trace_version: 1 as const, session_id: session.id, turn, customer_id: session.customer_id, seed: session.seed, model: label, started_at: startedAt, user_message: message };

  try {
    const result = await generateText({
      model,
      system: systemPrompt(session.db, buyer),
      messages: [...session.history, userMsg],
      tools: buildTools({ db: session.db, buyerId: session.customer_id }),
      stopWhen: isStepCount(LIMITS.MAX_STEPS_PER_TURN),
      temperature: 0.2,
      maxOutputTokens: LIMITS.MAX_OUTPUT_TOKENS,
    });
    const latency_ms = Math.round(performance.now() - t0);
    const steps: TurnTrace["steps"] = result.steps.map((s, i) => ({
      step: i,
      text: s.text,
      finish_reason: String(s.finishReason),
      tool_calls: s.toolCalls.map((c) => ({ id: c.toolCallId, name: c.toolName, args: c.input })),
      tool_results: s.toolResults.map((r) => ({ id: r.toolCallId, name: r.toolName, result: r.output })),
      usage: { input_tokens: s.usage.inputTokens ?? null, output_tokens: s.usage.outputTokens ?? null },
    }));
    const tool_calls = steps.flatMap((s) =>
      s.tool_calls.map((c) => ({ step: s.step, name: c.name, args: c.args, result: s.tool_results.find((r) => r.id === c.id)?.result ?? null })),
    );
    const u = result.totalUsage;
    const usage = { input_tokens: u.inputTokens ?? null, output_tokens: u.outputTokens ?? null, total_tokens: u.totalTokens ?? null };
    const reply = result.text.trim() || (buyer.preferred_language === "en" ? "Sorry, could you rephrase that?" : "Perdón, ¿me lo podés repetir?");

    session.history.push(userMsg, ...result.response.messages);
    session.turns = turn;
    if (!(await saveSession(session, loadedTurns, storage))) throw new ConcurrentWriteError(session.id);
    await appendTrace({ ...base, latency_ms, reply, finish_reason: String(result.finishReason), steps, tool_calls, usage, db_after: session.db, error: null });
    return { session_id: session.id, turn, reply, tool_calls, usage, latency_ms, model: label };
  } catch (err) {
    if (err instanceof ConcurrentWriteError) throw err;
    const latency_ms = Math.round(performance.now() - t0);
    await appendTrace({ ...base, latency_ms, reply: null, finish_reason: null, steps: [], tool_calls: [], usage: { input_tokens: null, output_tokens: null, total_tokens: null }, db_after: session.db, error: String(err) });
    throw err;
  }
}
