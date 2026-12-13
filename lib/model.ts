import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { createMockModel } from "./mock-model";

/**
 * The single place where the agent model is chosen.
 *  - MOCK_LLM=1                     -> deterministic rule-based mock (no network, no keys)
 *  - LLM_PROVIDER=openrouter (def.) -> OpenRouter, key OPENROUTER_API_KEY
 *  - LLM_PROVIDER=deepseek          -> DeepSeek's own API, key DEEPSEEK_API_KEY
 * AGENT_MODEL picks the model id (default deepseek/deepseek-chat on OpenRouter, deepseek-chat on DeepSeek).
 */
const PROVIDERS = {
  openrouter: { baseURL: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", defaultModel: "deepseek/deepseek-chat" },
  deepseek: { baseURL: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY", defaultModel: "deepseek-chat" },
} as const;

export type ProviderName = keyof typeof PROVIDERS;

export interface ModelChoice {
  model: LanguageModel;
  /** Label written into every trace, e.g. "openrouter:deepseek/deepseek-chat" or "mock". */
  label: string;
}

export const isMock = () => process.env.MOCK_LLM === "1";

export function getAgentModel(): ModelChoice {
  if (isMock()) return { model: createMockModel(), label: "mock:rule-based" };
  const providerName = (process.env.LLM_PROVIDER ?? "openrouter") as ProviderName;
  const p = PROVIDERS[providerName];
  if (!p) throw new Error(`Unknown LLM_PROVIDER ${providerName}. Use one of: ${Object.keys(PROVIDERS).join(", ")}`);
  const apiKey = process.env[p.keyEnv];
  if (!apiKey) throw new Error(`Missing ${p.keyEnv}. Set it, or run with MOCK_LLM=1.`);
  const modelId = process.env.AGENT_MODEL ?? p.defaultModel;
  const provider = createOpenAICompatible({ name: providerName, baseURL: p.baseURL, apiKey, includeUsage: true });
  return { model: provider.chatModel(modelId), label: `${providerName}:${modelId}` };
}
