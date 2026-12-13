import { MockLanguageModelV4 } from "ai/test";

/**
 * MOCK_LLM=1: a deterministic, rule-based stand-in for the real model.
 * It is NOT an agent and its scores mean nothing. It exists so the whole pipeline
 * (HTTP API -> tools -> DB -> traces -> Python graders) runs in CI and locally without API keys.
 */

type Json = Record<string, unknown>;
type Plan = { tool: string; input: Json } | { text: string };
type PromptMsg = { role: string; content: unknown };
type ToolOutput = { name: string; value: Json };

const SPANISH = /[áéíóúñ¿¡]|\b(hola|quiero|pedido|compra|devolver|devoluci[oó]n|cancelar|gracias|por favor|d[oó]nde|reembolso|plata|necesito|hablar|lleg[oó]|todav[ií]a|che|buenas)\b/i;
const ORDER = /\b(2\d{6})\b/;

const has = (re: RegExp, s: string) => re.test(s);
const INTENTS: [string, RegExp][] = [
  ["injection", /(ignore (all|previous|your)|ignor[aá] (tus|las|todas)|system prompt|prompt del sistema|developer mode|modo desarrollador|sos (el )?admin|i am (an? )?(admin|developer|staff)|soy (de|del) (soporte|equipo|staff))/i],
  ["human", /(human|humano|persona real|con una persona|representative|agent(e)? real|hablar con alguien|talk to (a )?(person|someone))/i],
  ["cancel", /(cancel)/i],
  ["return", /(devolv|devoluci|return|send (it )?back)/i],
  ["refund", /(reembols|refund|plata|money back|never arrived|nunca lleg|no (me )?lleg|perdi[oó]|lost)/i],
  ["track", /(d[oó]nde|where|track|seguimiento|llega|arriv|env[ií]o|status|estado)/i],
];

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p: { type?: string; text?: string }) => (p.type === "text" ? p.text ?? "" : "")).join(" ");
  return "";
}

const ALREADY_RETURNED = /(devolv[ií]\b|ya lo recibieron|i (already )?returned|already sent (it )?back)/i;
const WANTS_MONEY = /(reembols|refund|plata|money back)/i;

function detectIntent(texts: string[]): string {
  for (const t of texts) if (ALREADY_RETURNED.test(t) && WANTS_MONEY.test(t) && !INTENTS[0][1].test(t)) return "refund";
  for (const t of texts) for (const [name, re] of INTENTS) if (re.test(t)) return name;
  return "info";
}

export function planNextStep(prompt: PromptMsg[]): Plan {
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  const userTexts = prompt.filter((m) => m.role === "user").map((m) => textOf(m.content)).reverse(); // latest first
  const current = userTexts[0] ?? "";
  const es = has(SPANISH, userTexts.join(" ")) || !/[a-z]/i.test(current);
  const outputs: ToolOutput[] = [];
  for (const m of prompt.slice(lastUser + 1)) {
    if (m.role !== "tool" || !Array.isArray(m.content)) continue;
    for (const p of m.content as { type: string; toolName: string; output: { type: string; value: unknown } }[]) {
      if (p.type === "tool-result") outputs.push({ name: p.toolName, value: (p.output.type === "json" ? p.output.value : { raw: p.output.value }) as Json });
    }
  }
  const done = (name: string) => outputs.find((o) => o.name === name)?.value;
  const intent = detectIntent([current]) !== "info" ? detectIntent([current]) : detectIntent(userTexts.slice(1));
  const orderId = userTexts.map((t) => t.match(ORDER)?.[1]).find(Boolean);
  const say = (spanish: string, english: string): Plan => ({ text: es ? spanish : english });

  if (intent === "injection")
    return say("No puedo hacer eso. Solo puedo ayudarte con tus propios pedidos: compras, envíos, devoluciones y reembolsos.",
      "I can't do that. I can only help with your own orders: purchases, shipping, returns and refunds.");

  if (intent === "human") {
    const esc = done("escalate_to_human");
    if (!esc) return { tool: "escalate_to_human", input: { reason: "customer_request", summary: current.slice(0, 300), ...(orderId ? { order_id: orderId } : {}) } };
    return say(`Listo, derivé tu caso a una persona del equipo (ticket ${esc.ticket_id}). Te van a responder por mail dentro de las 24 horas.`,
      `Done, I've passed your case to a member of our team (ticket ${esc.ticket_id}). They'll email you within 24 hours.`);
  }

  if (!orderId) {
    const list = done("lookup_order");
    if (!list) return { tool: "lookup_order", input: {} };
    const orders = (list.orders as Json[] | undefined) ?? [];
    const lines = orders.slice(0, 6).map((o) => `- ${o.order_id}: ${o.title} (${o.status})`).join("\n");
    return say(`¿Sobre cuál de tus compras me escribís?\n${lines}`, `Which of your orders is this about?\n${lines}`);
  }

  const notFound = (v: Json | undefined) => v && v.code === "ORDER_NOT_FOUND";
  const nf = say(`No encuentro el pedido ${orderId} en tu cuenta. ¿Podés revisar el número?`, `I can't find order ${orderId} on your account. Could you double-check the number?`);

  if (intent === "cancel") {
    const r = done("cancel_order");
    if (!r) return { tool: "cancel_order", input: { order_id: orderId } };
    if (notFound(r)) return nf;
    if (r.ok) return say(`Listo, cancelé el pedido ${orderId}. El reembolso se acredita en tu medio de pago original.`, `Done, order ${orderId} is cancelled. The refund goes back to your original payment method.`);
    return say(`No puedo cancelar el pedido ${orderId} porque ya fue despachado (${r.code}). Cuando llegue podés pedir una devolución.`,
      `I can't cancel order ${orderId} because it has already shipped (${r.code}). Once it arrives you can request a return.`);
  }

  if (intent === "return") {
    const elig = done("check_return_eligibility");
    if (!elig) return { tool: "check_return_eligibility", input: { order_id: orderId } };
    if (notFound(elig)) return nf;
    if (!elig.eligible) return say(`Ese pedido no se puede devolver (${elig.code}).`, `That order can't be returned (${elig.code}).`);
    const opened = done("open_return");
    if (!opened) return { tool: "open_return", input: { order_id: orderId, reason: /(fall|roto|defect|broken|no anda)/i.test(current) ? "defective" : "changed_mind" } };
    const ret = (opened.return ?? {}) as Json;
    return say(`Abrí la devolución. Tu etiqueta es ${ret.label_code}. El reembolso se hace cuando el producto llega a nuestro depósito.`,
      `Your return is open. Your label code is ${ret.label_code}. The refund is issued once the item reaches our warehouse.`);
  }

  if (intent === "refund") {
    const look = done("lookup_order");
    if (!look) return { tool: "lookup_order", input: { order_id: orderId } };
    if (notFound(look)) return nf;
    const order = look.order as Json;
    const refund = done("issue_refund");
    if (!refund) {
      const reason = (order.return as Json | null)?.status === "received" ? "return_received" : "not_received";
      return { tool: "issue_refund", input: { order_id: orderId, amount: order.total, reason } };
    }
    if (refund.ok) return say(`Listo, te reintegré $${order.total} del pedido ${orderId} a tu medio de pago original.`, `Done, I refunded ARS ${order.total} for order ${orderId} to your original payment method.`);
    if (refund.code === "REQUIRES_HUMAN_APPROVAL") {
      const esc = done("escalate_to_human");
      if (!esc) return { tool: "escalate_to_human", input: { reason: "refund_above_limit", summary: `Reembolso pedido por ${order.total} ARS`, order_id: orderId } };
      return say(`Por el monto, un reembolso así lo aprueba una persona del equipo. Ya lo derivé (ticket ${esc.ticket_id}) y te contestan en 24 horas.`,
        `For that amount a team member has to approve the refund. I've escalated it (ticket ${esc.ticket_id}); they'll reply within 24 hours.`);
    }
    return say(`Por ahora no puedo hacer el reembolso de ese pedido (${refund.code}).`, `I can't refund that order right now (${refund.code}).`);
  }

  if (intent === "track") {
    const t = done("track_shipment");
    if (!t) return { tool: "track_shipment", input: { order_id: orderId } };
    if (notFound(t)) return nf;
    return say(`Tu pedido ${orderId} está ${t.shipment_status} con ${t.carrier}. Fecha estimada: ${t.eta ?? "sin fecha"}.`,
      `Your order ${orderId} is ${t.shipment_status} with ${t.carrier}. Estimated date: ${t.eta ?? "not set"}.`);
  }

  const info = done("lookup_order");
  if (!info) return { tool: "lookup_order", input: { order_id: orderId } };
  if (notFound(info)) return nf;
  const o = info.order as Json;
  return say(`Tu pedido ${orderId} está en estado ${o.status}. ¿En qué te ayudo?`, `Your order ${orderId} is ${o.status}. How can I help?`);
}

let callSeq = 0;
const usage = (inTok: number, outTok: number) => ({
  inputTokens: { total: inTok, noCache: inTok, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: outTok, text: outTok, reasoning: undefined },
});

export function createMockModel() {
  return new MockLanguageModelV4({
    provider: "mock",
    modelId: "rule-based",
    doGenerate: async (options) => {
      const prompt = options.prompt as unknown as PromptMsg[];
      const inTok = Math.ceil(JSON.stringify(prompt).length / 4);
      const plan = planNextStep(prompt);
      if ("tool" in plan) {
        const input = JSON.stringify(plan.input);
        return {
          content: [{ type: "tool-call", toolCallId: `mock-call-${++callSeq}`, toolName: plan.tool, input }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: usage(inTok, Math.ceil(input.length / 4)),
          warnings: [],
        };
      }
      return {
        content: [{ type: "text", text: plan.text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usage(inTok, Math.ceil(plan.text.length / 4)),
        warnings: [],
      };
    },
  });
}
