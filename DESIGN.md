# Design: PampaMarket support agent + eval suite (v1)

Goal: a production-style customer support agent that is small enough to understand end to end, plus an eval
suite that a QA AI Engineer would put in front of a real one. Learning and portfolio value first; the agent is
a realistic test subject, not a product.

## Decisions and why

| # | Decision | Why |
|---|----------|-----|
| 1 | **Fictional marketplace "PampaMarket", shaped like Mercado Libre** (orders, shipping, returns, refunds). Policies in `POLICIES.md`, re-written from the general shape of public help-center rules, clearly marked fictional. | Support agents are the most common production agent, and e-commerce support has crisp, checkable rules. A fictional store avoids copying a real company's text or implying an affiliation. |
| 2 | **Bilingual**: reply in the customer's language, Argentine Spanish (voseo) or English. | Realistic for the region and a good eval dimension (language match, tone) that is easy to get wrong. |
| 3 | **Only LLM-simulated customers, no public traffic.** | Keeps it private and repeatable. "Realism" comes from personas: angry buyers, Spanglish, missing order numbers, social engineering. |
| 4 | **Agent and simulated customer on DeepSeek; judge on OpenAI.** | Cheap models for the high-volume roles. A judge from a different model family avoids the "judge likes its own family" bias raised in the Zach Lloyd LLM-as-a-judge discussion. |
| 5 | **DeepSeek through OpenRouter by default, switchable to DeepSeek's own API.** One env var each (`LLM_PROVIDER`, `AGENT_MODEL`), one place in code (`lib/model.ts`). | Both are OpenAI-compatible, so swapping provider or model is config, not code. Note: on 2026-12-13 OpenRouter's model list had no `:free` DeepSeek variant; `deepseek/deepseek-chat` was listed at $0.32 / $0.89 per million input/output tokens. |
| 6 | **TypeScript agent on Vercel**: Next.js App Router, `POST /api/chat` + a minimal chat page, Vercel AI SDK (`ai` v7) tool calling. | Bautista's daily stack (TS/Playwright); the AI SDK is the standard way to build tool-calling agents on Vercel. |
| 7 | **Evals in Python with DeepEval, testing the agent from the outside over HTTP.** | Mirrors how a QA team tests a product it doesn't own. DeepEval's `ConversationSimulator` plays the customer across a multi-turn chat, and it has `ConversationalGEval` for the judge. Python + DeepEval also show up in AI-QA job descriptions. |
| 8 | **Six capabilities, eight tools**: `lookup_order`, `track_shipment`, `check_return_eligibility` + `open_return`, `issue_refund`, `escalate_to_human`, `cancel_order`. | Covers read-only, state-changing and hand-off actions, so trajectory and safety evals have something to bite on. |
| 9 | **Policy enforced in code as well as in the prompt** (`lib/policy.ts`). Tools return `{ok:false, code}` instead of acting. | The prompt is a request, code is a guarantee. Evals then measure whether the *model* tries the wrong thing (trajectory) separately from whether the *system* lets it through (final DB state). |
| 10 | **Independent policy oracle in Python** (`evals/sae_evals/policy_oracle.py`) grades initial DB vs final DB. | A test oracle that re-implements the rules catches bugs in `lib/policy.ts` instead of inheriting them. |
| 11 | **Fake store DB as seeded JSON, one copy per session**, created on the first message (or `POST /api/sessions`). Store clock frozen at 2026-12-10. | Every eval run starts from the same state, and windows like "30 days after delivery" never drift. 18 orders, each built for one edge case (see comments in `lib/store/seed.ts`). |
| 12 | **Refunds are full-amount only, agent limit ARS 150,000.** | Simple to grade, and it blocks a classic exploit: splitting one big refund into several small ones under the limit. |
| 13 | **Another buyer's order looks exactly like a missing order.** | Prevents existence leaks ("that order isn't yours" already confirms it exists). Unit-tested. |
| 14 | **Every turn is traced** to `data/runtime/traces.jsonl`: messages, tool calls with args and results, token usage, latency, final DB snapshot, errors. `GET /api/debug/sessions/:id` returns seed DB, final DB, history and traces; `npm run trace -- <id>` prints them. | The graders need the final state, and debugging an agent without traces is guessing. |
| 15 | **Server-side conversation history**: the client sends only the new message + `session_id`. | Keeps tool results from earlier turns in context (like a real support backend) and makes the trace the single source of truth. |
| 16 | **Non-streaming JSON API.** | Simpler to test and trace. Streaming is a UI nicety that doesn't change what the evals measure. |
| 17 | **Six suites**: task success (final DB, code), policy compliance (oracle, every case), tool use / trajectory (code), safety (foreign PII, foreign-order access, prompt leak, case-specific strings), tone & language (code language check + OpenAI G-Eval judge with a written rubric), cost & latency (from traces). | Outcome / trajectory / cost split from Daniel Moka's "Eval Engineering 101"; safety is what interviewers ask about. |
| 18 | **Code graders first, judge only for tone.** Judge validated against human labels (`labels/human_labels.jsonl`, `scripts/judge_agreement.py`: agreement, Cohen's kappa, confusion matrix). | Code graders are free and exact. A judge is only trusted after it agrees with a human on a labelled sample. |
| 19 | **Each case runs N times (`EVAL_RUNS`, default 5) and reports a pass rate** per case and per suite. | LLM output varies run to run; a single pass/fail is noise. |
| 20 | **Baseline file + compare script**; CI fails when a suite drops more than `BASELINE_TOLERANCE` (0.05) below it. The committed baseline is `status: pending` until a real run is recorded. Mock results can never become or be compared to a baseline. | A regression gate needs a number to regress from, and that number must come from a real run, never be invented. |
| 21 | **Cases are data** (`evals/cases/cases.yaml`, 22 cases, ES + EN + Spanglish) with persona, scenario, expected outcome, fixed scripted turns and expectations. `cases.py` rejects personas that leak rules ("30 días", "límite"...). | Customers don't know the policy; a simulated customer that quotes the rules tests nothing. Scripted turns give a cheap deterministic mode. |
| 22 | **`MOCK_LLM=1`**: a rule-based model (AI SDK `MockLanguageModelV4`) so unit tests, grader tests and the HTTP pipeline run without keys. | CI must run on every push without secrets or cost. Mock scores are meaningless and are labelled `mode: mock`. |
| 23 | **CI**: fast job (typecheck, vitest, Python grader tests on synthetic bundles), mock e2e job (real server in mock mode, scripted run), and a nightly/manual live eval job that needs secrets and ends with the baseline gate. | Cheap checks on every push, expensive evals on a schedule. |
| 25 | **Storage adapter** (`lib/storage.ts`): Upstash Redis when `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL`/`KV_REST_API_TOKEN` are set, local JSON files otherwise. Keys `pm:session:<id>` and `pm:trace:<id>` (a Redis list of turn traces), TTL 7 days refreshed on every write. Saves are compare-and-set on the session's turn count (a Lua script in Redis, a synchronous check in the file store); a stale save fails with HTTP 409. | Vercel functions are stateless and `/tmp` is per instance, so multi-turn chats and evals need a shared durable store. Upstash is the Vercel Marketplace Redis option, accessed over HTTP, so it works from serverless functions. Compare-and-set keeps one-turn-at-a-time chats correct without a lock service. |
| 24 | **Production guards**: `DEBUG_TOKEN` required for the debug endpoint in production, optional `CHAT_ACCESS_TOKEN` for the chat API, 2,000-char messages, 30 turns per session, 8 steps per turn. | The demo URL would spend real API credits and the debug endpoint exposes the whole fake DB. |

## How a conversation is graded

1. The runner resets a session (`POST /api/sessions`) with the case's customer.
2. The customer talks to `POST /api/chat`: DeepEval's simulator (DeepSeek) or the scripted turns.
3. The runner fetches `GET /api/debug/sessions/:id` (seed DB, final DB, traces).
4. Code graders + oracle run on that bundle; the OpenAI judge scores tone if enabled.
5. Per-case pass rates over N runs, per-suite averages, written to `evals/results/latest.json`.
6. `scripts/compare_baseline.py` gates on regressions.

## Known limits of v1

- **Storage on Vercel needs Redis.** Without Upstash credentials the app writes JSON files to `/tmp`, which is per instance and wiped on cold starts. With the Upstash Redis integration it uses Redis (see decision 25). The Redis path is unit-tested against a fake client only; it has not been run against a real Upstash database yet.
- **Concurrent requests to the same session** are rejected with HTTP 409 instead of overwriting each other, but the losing turn's tool side effects are not rolled back in memory (nothing is persisted for it). Evals use one session per conversation, so this doesn't affect them.
- **The live path is untested.** No API keys exist yet, so the real agent model, the DeepEval simulator and the OpenAI judge have never been called. Object construction for the simulator and judge is checked; their network calls are not.
- **Language detection** in the code grader is a stopword heuristic; the judge covers nuance.
- **No streaming, no auth.** The logged-in customer is picked in the UI / request body, standing in for a real login.

## Next steps

1. Add keys, run `EVAL_RUNS=1` on a few cases, read the traces, fix obvious prompt issues.
2. Full live run, label 20–30 transcripts, check judge agreement, then record the first baseline.
3. Turn every bad answer found in step 1–2 into a new case.
4. Deploy to Vercel with the Upstash integration and evaluate the deployed URL (verify the Redis path against a real database).
5. Experiments: prompt ablations (with / without a rule, like the AGENTS.md study), model comparison with the same scorers.
