# PampaMarket support agent + DeepEval suite

A production-style customer support agent for a **fictional** Mercado Libre-style marketplace (orders, shipping,
returns, refunds; Spanish and English), and an eval suite that grades it from the outside.

- Agent: Next.js on Vercel, Vercel AI SDK tool calling, DeepSeek via OpenRouter (or DeepSeek's API).
- Evals: Python + DeepEval. LLM-simulated customers (DeepSeek), code graders on the final DB state, an OpenAI judge for tone validated against your own labels, pass rates over N runs, a baseline gate in CI.
- Everything also runs **without API keys** in `MOCK_LLM=1` mode.

Why it's built this way: [DESIGN.md](DESIGN.md). Store rules: [POLICIES.md](POLICIES.md). Repo rules for agents: [AGENTS.md](AGENTS.md).

## Layout

```
app/                    chat page, POST /api/chat, POST /api/sessions, GET /api/debug/sessions/:id
lib/agent.ts            one turn: model + tools + history + trace
lib/tools.ts            the 8 tools (6 capabilities), policy enforced in code
lib/policy.ts           policy rules (mirror of POLICIES.md)
lib/prompt.ts           system prompt
lib/model.ts            model/provider choice (the one-line switch)
lib/mock-model.ts       MOCK_LLM=1 rule-based model
lib/store/              seed data (18 edge-case orders) and per-session JSON store
lib/trace.ts            JSONL traces
scripts/                trace.ts (print a conversation), export-seed.ts
tests/                  vitest unit + mock agent-loop tests
evals/
  cases/cases.yaml      22 starter cases (ES, EN, Spanglish)
  sae_evals/            runner, simulator, graders, policy oracle, judge, baseline, agreement
  rubrics/              tone & language rubric (judge + humans)
  labels/               human_labels.jsonl (empty template) + instructions
  baseline/             baseline.json (PENDING until a real run)
  scripts/              compare_baseline.py, judge_agreement.py
  tests/                pytest for graders/oracle/scripts with synthetic data, plus an e2e smoke test
.github/workflows/ci.yml
```

## Run it yourself (macOS or Linux)

Needs Node 20.9+ and Python 3.10+ (macOS: `brew install node python`). Two keys: an OpenRouter key (agent and simulated customer, DeepSeek) and an OpenAI key (judge).

1. **Keys.** `cp .env.example .env.local`, then fill `OPENROUTER_API_KEY` and `OPENAI_API_KEY` in it. Leave `MOCK_LLM` commented out. The evals read the same `.env.local`, so you only set the keys once.
2. **Chat with the agent.** `npm ci && npm run dev`, then open <http://localhost:3000>. Pick "Lucía" or "John", tick "show tool calls", and try "Hola, quiero cancelar el pedido 2000001". Order numbers to try are in `lib/store/seed.ts` (one edge case each). Leave this terminal running.
3. **Run the evals** in a second terminal:
   ```bash
   cd evals
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   python -m sae_evals.run --case es_cancel_paid --runs 1     # one case, one run (about a minute)
   python -m sae_evals.run                                     # all 22 cases x 5 runs
   ```
   Results go to `evals/results/latest.json`. To read a conversation: `npm run trace -- <session_id> --db` (the session ids are in the results file).

Notes:
- If your OpenAI account has no credit, send the judge through OpenRouter instead: `JUDGE_PROVIDER=openrouter JUDGE_MODEL=openai/gpt-4o-mini` (put it in `.env.local`).
- With very low OpenRouter credit, set `EVAL_CONCURRENCY=1`; parallel requests can fail with 402 "in-flight requests exceed credits".
- Don't run `compare_baseline.py --update` until you've read a few traces and are happy with the run; the baseline is still pending.

## Setup

```bash
npm install
cp .env.example .env.local     # MOCK_LLM=1 by default

cd evals
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt          # or requirements-ci.txt for graders only (no DeepEval)
```

## Run the agent

```bash
MOCK_LLM=1 npm run dev                     # no keys; http://localhost:3000
OPENROUTER_API_KEY=... npm run dev         # real agent, deepseek/deepseek-chat on OpenRouter
LLM_PROVIDER=deepseek DEEPSEEK_API_KEY=... AGENT_MODEL=deepseek-chat npm run dev
```

API:

```bash
curl -s localhost:3000/api/chat -H 'content-type: application/json' \
  -d '{"session_id":"demo-1","customer_id":"B-1001","message":"Hola, quiero cancelar el pedido 2000001"}'
curl -s localhost:3000/api/debug/sessions/demo-1      # seed DB, final DB, history, traces
npm run trace -- demo-1 --db                           # same, printed for humans
```

Customers: `B-1001` Lucía (ES), `B-2002` John (EN). `B-3003` Martín exists only as the "other buyer" for data-leak tests.

## Tests (no keys)

```bash
npm run typecheck && npm test                     # TS unit tests + agent loop in mock mode
cd evals && pytest -m "not e2e"                   # graders, policy oracle, baseline, agreement
```

## Run the evals

Start the agent first (another terminal). For `next start` set `ALLOW_DEBUG=1` or `DEBUG_TOKEN`.

```bash
cd evals
# Plumbing check, no keys (agent started with MOCK_LLM=1). Scores mean nothing.
MOCK_LLM=1 AGENT_BASE_URL=http://localhost:3000 python -m sae_evals.run --runs 1

# Real run: agent started with OPENROUTER_API_KEY; simulator + judge need keys here too
export OPENROUTER_API_KEY=... OPENAI_API_KEY=... AGENT_BASE_URL=http://localhost:3000
python -m sae_evals.run --case es_cancel_paid --runs 1    # start small
python -m sae_evals.run                                    # all cases x EVAL_RUNS (default 5)
python scripts/compare_baseline.py                         # exit 1 on regression
python scripts/compare_baseline.py --update                # record the first real baseline (live runs only)
python scripts/judge_agreement.py --export                 # transcripts to label -> labels/to_label.md
python scripts/judge_agreement.py                          # judge vs your labels
```

Useful env vars: `EVAL_RUNS`, `SIMULATOR=scripted|deepeval`, `SIM_PROVIDER`, `SIMULATOR_MODEL`, `JUDGE_MODEL`,
`SKIP_JUDGE=1`, `MAX_USER_TURNS`, `MAX_COST_USD_PER_CONVERSATION`, `MAX_TURN_LATENCY_MS`, `BASELINE_TOLERANCE`.
All listed in `.env.example`.

Rough cost of a full run: 22 cases x 5 runs = 110 conversations, each a few agent turns plus simulator and judge calls.
Read real numbers from `summary.avg_cost_usd_per_conversation` after a small run before launching a big one.

## Deploy to Vercel (not done yet)

1. Import the repo in Vercel (framework: Next.js, defaults are fine; no `vercel.json` needed). All API routes run on the Node.js runtime, and `/api/chat` allows up to 60 s per turn.
2. Add the **Upstash Redis** integration from the Vercel Marketplace to the project. It sets the REST credentials (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL`/`KV_REST_API_TOKEN`) and sessions, store state and traces are then stored in Redis, shared by every function instance and durable across cold starts. Without them the app falls back to `/tmp`, which is per instance and lost on cold starts, so multi-turn chats and evals against the deployed URL would break.
3. Set the environment variables:

| Variable | Required | Purpose |
|---|---|---|
| `OPENROUTER_API_KEY` | yes | Agent model (DeepSeek via OpenRouter) |
| `AGENT_MODEL` | no | Default `deepseek/deepseek-chat` |
| `LLM_PROVIDER` | no | `openrouter` (default) or `deepseek` (then set `DEEPSEEK_API_KEY` instead) |
| `DEBUG_TOKEN` | yes | Protects `GET /api/debug/sessions/:id`, which the evals read; without it the endpoint returns 404 in production |
| `CHAT_ACCESS_TOKEN` | optional | If set, `/api/chat` and `/api/sessions` require header `x-access-token` |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | yes (storage) | Set by the Upstash integration |
| `KV_REST_API_URL` + `KV_REST_API_TOKEN` | alternative | Older naming, also accepted |
| `STORAGE_TTL_SECONDS` | no | Redis expiry, default 7 days |

Do **not** set `MOCK_LLM` on Vercel unless you want the rule-based mock.

4. Run the evals against the deployment from your machine:
   ```bash
   cd evals
   AGENT_BASE_URL=https://<your-app>.vercel.app DEBUG_TOKEN=<same token> CHAT_ACCESS_TOKEN=<if set> python -m sae_evals.run
   ```
   `npm run trace -- <session_id>` also reads Redis when the Upstash variables are in `.env.local` (e.g. via `vercel env pull`).

## CI

`.github/workflows/ci.yml`: `fast` (push/PR, no keys), `mock-e2e` (real server in mock mode),
`evals` (nightly + manual, needs secrets `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `DEBUG_TOKEN`; ends with the baseline gate).
