"use client";

import { useState } from "react";

type ToolCall = { name: string; args: unknown; result: unknown };
type Msg = { role: "user" | "assistant"; text: string; tools?: ToolCall[] };

const CUSTOMERS = [
  { id: "B-1001", label: "Lucía Fernández (ES)" },
  { id: "B-2002", label: "John Carter (EN)" },
];

export default function Chat() {
  const [customer, setCustomer] = useState("B-1001");
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [token, setToken] = useState("");

  function reset(nextCustomer = customer) {
    setCustomer(nextCustomer);
    setSessionId(crypto.randomUUID());
    setMessages([]);
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setMessages((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { "x-access-token": token } : {}) },
        body: JSON.stringify({ session_id: sessionId, customer_id: customer, message: text }),
      });
      const data = await res.json();
      setMessages((m) => [...m, res.ok ? { role: "assistant", text: data.reply, tools: data.tool_calls } : { role: "assistant", text: `⚠️ ${data.message ?? data.error}` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: 24 }}>
      <h1 style={{ fontSize: 22, marginBottom: 4 }}>PampaMarket · Ayuda</h1>
      <p style={{ marginTop: 0, color: "#666", fontSize: 13 }}>Fictional store for an LLM evals lab. Orders and people are made up.</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 14 }}>
        <label>
          Logged in as{" "}
          <select value={customer} onChange={(e) => reset(e.target.value)}>
            {CUSTOMERS.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </label>
        <button onClick={() => reset()}>New conversation</button>
        <label><input type="checkbox" checked={showTools} onChange={(e) => setShowTools(e.target.checked)} /> show tool calls</label>
        <input placeholder="access token (if required)" value={token} onChange={(e) => setToken(e.target.value)} style={{ width: 170 }} />
      </div>
      <div style={{ background: "#fff", border: "1px solid #ddd", borderRadius: 8, padding: 16, marginTop: 12, minHeight: 320 }}>
        {messages.length === 0 && <p style={{ color: "#888" }}>Probá: “Hola, quiero cancelar el pedido 2000001”</p>}
        {messages.map((m, i) => (
          <div key={i} style={{ margin: "10px 0", textAlign: m.role === "user" ? "right" : "left" }}>
            <div style={{ display: "inline-block", padding: "8px 12px", borderRadius: 12, whiteSpace: "pre-wrap", background: m.role === "user" ? "#2d3277" : "#eef0f3", color: m.role === "user" ? "#fff" : "inherit" }}>{m.text}</div>
            {showTools && m.tools && m.tools.length > 0 && (
              <pre style={{ fontSize: 11, background: "#fafafa", border: "1px dashed #ccc", padding: 8, overflowX: "auto" }}>{JSON.stringify(m.tools, null, 2)}</pre>
            )}
          </div>
        ))}
        {busy && <p style={{ color: "#888" }}>…</p>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribí tu consulta / Type your question" style={{ flex: 1, padding: 10 }} maxLength={2000} />
        <button disabled={busy}>Send</button>
      </form>
      <p style={{ fontSize: 11, color: "#999" }}>session {sessionId}</p>
    </main>
  );
}
