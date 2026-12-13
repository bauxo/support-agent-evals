# AGENTS.md

Rules for any coding agent (or human) working in this repo.

## What this is
A fictional e-commerce support agent (Next.js + Vercel AI SDK) and a Python/DeepEval suite that grades it over HTTP.
Read DESIGN.md before changing architecture, POLICIES.md before touching any rule.

## Commands that must pass before you say "done"
```bash
npm run typecheck && npm test
cd evals && pytest -m "not e2e"
```
If you touched the API, tools, traces or graders, also run the mock pipeline:
```bash
MOCK_LLM=1 ALLOW_DEBUG=1 npm run build && MOCK_LLM=1 ALLOW_DEBUG=1 npx next start -p 3000 &
cd evals && MOCK_LLM=1 AGENT_BASE_URL=http://localhost:3000 pytest -m e2e && MOCK_LLM=1 python -m sae_evals.run --runs 1
```

## Rules
1. **A policy lives in three places.** Any rule change updates POLICIES.md, `lib/policy.ts` (+ `lib/prompt.ts` if the model must know it) and `evals/sae_evals/policy_oracle.py`, with tests on both sides. Never import the TS policy into the oracle or the other way round; they are independent on purpose.
2. **Tools never trust the model.** Every state change goes through a policy check and is scoped to the session's buyer. Never add a tool argument for buyer id.
3. **Another buyer's order must look identical to a missing order.** Don't add "not your order" messages.
4. **Never invent eval results.** `evals/baseline/baseline.json` changes only through `python scripts/compare_baseline.py --update` after a live run. Don't hand-edit scores, don't record mock runs, don't commit `evals/results/`.
5. **Don't weaken a grader or a case to make a run pass.** If a case is wrong, fix it in its own commit and say why.
6. **Cases must not leak rules.** Personas and scenarios describe the customer and what they want, never the policy. `cases.py` blocks the obvious leaks; don't work around it.
7. **New failure found = new case.** When a live run or manual chat shows a bad answer, add a case to `evals/cases/cases.yaml` reproducing it.
8. **Keep MOCK_LLM=1 working.** CI runs without keys. Mock output is not a quality signal; never report mock scores as results.
9. **The model is config.** Change models with `LLM_PROVIDER` / `AGENT_MODEL` / `SIMULATOR_MODEL` / `JUDGE_MODEL`, not code. Keep the judge in a different model family from the agent.
10. **Seed changes**: edit `lib/store/seed.ts`, then `npx tsx scripts/export-seed.ts` (the vitest fixture test fails otherwise). Keep the store clock frozen.
11. **No secrets in the repo.** Keys go in `.env.local` (gitignored) or CI secrets. `data/runtime/` (sessions, traces) is gitignored.
12. Code style: TypeScript strict, no `any`; Python typed where it helps, pure functions for graders.
13. **Storage goes through `lib/storage.ts`.** Don't read or write session/trace files directly. Keep both backends (file and Upstash) behaving the same, and keep the compare-and-set save semantics.
