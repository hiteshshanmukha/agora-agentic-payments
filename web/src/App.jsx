import React, { useEffect, useMemo, useRef, useState } from "react";

const ORCH = import.meta.env.VITE_ORCH_URL || "http://localhost:4040";
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

const TIER = {
  high: { label: "High quality", color: "#34d399" },
  medium: { label: "Balanced", color: "#fbbf24" },
  low: { label: "Budget", color: "#f87171" },
};

const EVENT_ICON = {
  job_start: "▶",
  selected: "◎",
  payment: "$",
  work: "✎",
  validated: "✓",
  feedback: "★",
  job_done: "■",
  run_complete: "✔",
  warn: "!",
  error: "✕",
};

export default function App() {
  const [meta, setMeta] = useState(null);
  const [agents, setAgents] = useState([]);
  const [events, setEvents] = useState([]);
  const [running, setRunning] = useState(false);
  const [connected, setConnected] = useState(false);
  const [jobs, setJobs] = useState(6);
  const [selectedId, setSelectedId] = useState(null);
  const feedRef = useRef(null);

  async function fetchState() {
    try {
      const r = await fetch(`${ORCH}/api/state`);
      const s = await r.json();
      setMeta(s);
      setAgents(s.agents || []);
      setRunning(s.running);
    } catch {
      setMeta(null);
    }
  }

  useEffect(() => {
    fetchState();
    const es = new EventSource(`${ORCH}/api/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (m) => {
      const ev = JSON.parse(m.data);
      if (ev.type === "connected") return;
      if (ev.type === "selected") setSelectedId(ev.agentId);
      if (["feedback", "job_done", "run_complete"].includes(ev.type)) fetchState();
      if (ev.type === "run_complete" || ev.type === "error") setRunning(false);
      if (ev.type === "job_start") setRunning(true);
      if (["selected", "payment", "validated", "feedback", "job_start", "run_complete", "warn", "error"].includes(ev.type)) {
        setEvents((prev) => [...prev.slice(-160), ev]);
      }
    };
    return () => es.close();
  }, []);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" });
  }, [events]);

  async function runRound() {
    setRunning(true);
    await fetch(`${ORCH}/api/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobs: Number(jobs) }),
    }).catch(() => setRunning(false));
  }

  const stats = useMemo(() => {
    let paid = 0, payments = 0, txs = 0;
    for (const e of events) {
      if (e.type === "payment") { payments++; paid += e.amountUsdc || 0; }
      if (e.tx) txs++;
    }
    return { paid, payments, txs };
  }, [events]);

  const ranked = useMemo(
    () => [...agents].sort((a, b) => (b.reputation?.score ?? -1) - (a.reputation?.score ?? -1)),
    [agents]
  );
  const explorer = meta?.explorer || "https://testnet.snowtrace.io";

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">▲</span>
          <div>
            <h1>Agora</h1>
            <p>Trustless agent-to-agent marketplace · x402 + ERC-8004 on Avalanche</p>
          </div>
        </div>
        <div className="meta">
          <span className={`pill ${connected ? "live" : "off"}`}>{connected ? "● live" : "○ offline"}</span>
          <span className="pill net">{meta?.network || "…"} · {meta?.chainId || ""}</span>
          {meta?.operator && (
            <a className="pill link" href={`${explorer}/address/${meta.operator}`} target="_blank" rel="noreferrer">
              operator {short(meta.operator)}
            </a>
          )}
        </div>
      </header>

      {meta?.contracts && (
        <div className="contracts">
          {Object.entries(meta.contracts).map(([k, v]) => (
            <a key={k} href={`${explorer}/address/${v}`} target="_blank" rel="noreferrer" className="contract">
              <span>{k}</span>
              <code>{short(v)}</code>
            </a>
          ))}
        </div>
      )}

      <div className="controls">
        <button className="run" onClick={runRound} disabled={running}>
          {running ? "Running autonomous round…" : "▶ Run autonomous round"}
        </button>
        <label>
          jobs
          <input type="number" min="1" max="30" value={jobs} onChange={(e) => setJobs(e.target.value)} disabled={running} />
        </label>
        <div className="stats">
          <Stat label="jobs run" value={meta?.jobsRun ?? 0} />
          <Stat label="USDC paid" value={stats.paid.toFixed(3)} />
          <Stat label="on-chain txs" value={stats.txs} />
        </div>
      </div>

      <main className="grid">
        <section className="agents">
          <h2>Agents <span>discovered on-chain via ERC-8004 Identity Registry</span></h2>
          {ranked.length === 0 && <div className="empty">Waiting for agents… start the services.</div>}
          {ranked.map((a, i) => (
            <AgentCard key={a.agentId} agent={a} rank={i + 1} selected={selectedId === a.agentId} explorer={explorer} />
          ))}
        </section>

        <section className="feed">
          <h2>Live activity <span>every step settles on Avalanche</span></h2>
          <div className="feedlist" ref={feedRef}>
            {events.length === 0 && <div className="empty">No activity yet — run a round.</div>}
            {events.map((e, i) => (
              <EventRow key={i} ev={e} />
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function AgentCard({ agent, rank, selected, explorer }) {
  const tierName = agent.name?.includes("Sage") ? "high" : agent.name?.includes("Scribe") ? "medium" : "low";
  const tier = TIER[tierName] || TIER.medium;
  const score = agent.reputation?.score;
  const pct = score == null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <div className={`card ${selected ? "selected" : ""}`}>
      <div className="card-head">
        <span className="rank">#{rank}</span>
        <div className="card-name">
          <strong>{agent.name}</strong>
          <em>{agent.description}</em>
        </div>
        <span className="tier" style={{ background: tier.color }}>{tier.label}</span>
      </div>
      <div className="repbar">
        <div className="repfill" style={{ width: `${pct}%`, background: tier.color }} />
      </div>
      <div className="card-foot">
        <span className="rep">{score == null ? "unrated" : `${score.toFixed(1)} / 100`}</span>
        <span>{agent.reputation?.count ?? 0} reviews</span>
        <span>{agent.validation?.count ?? 0} validations</span>
        <span>{agent.priceLabel}</span>
        <a href={`${explorer}/address/${agent.wallet}`} target="_blank" rel="noreferrer">{short(agent.wallet)}</a>
      </div>
    </div>
  );
}

function EventRow({ ev }) {
  const icon = EVENT_ICON[ev.type] || "·";
  let text = null;
  switch (ev.type) {
    case "job_start": text = <>Job <b>#{ev.jobId}</b> — “{ev.doc?.slice(0, 64)}…”</>; break;
    case "selected": text = <>Selected <b>{ev.name}</b> — {ev.reason}</>; break;
    case "payment": text = <>Paid <b>{ev.amountUsdc} USDC</b> to {ev.name} via x402</>; break;
    case "validated": text = <>Validated <b>{ev.name}</b>: <b>{ev.score}/100</b></>; break;
    case "feedback": text = <>Reputation feedback for <b>{ev.name}</b>: <b>{ev.score}/100</b></>; break;
    case "run_complete": text = <>Round complete — {ev.jobsRun} jobs</>; break;
    case "warn": text = <>{ev.message}</>; break;
    case "error": text = <>Error: {ev.message}</>; break;
    default: text = ev.type;
  }
  return (
    <div className={`event ev-${ev.type}`}>
      <span className="ico">{icon}</span>
      <span className="txt">{text}</span>
      {ev.txUrl && (
        <a className="tx" href={ev.txUrl} target="_blank" rel="noreferrer">tx ↗</a>
      )}
    </div>
  );
}
