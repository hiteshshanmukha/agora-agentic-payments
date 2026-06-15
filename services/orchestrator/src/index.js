// Orchestrator HTTP + SSE server that drives the dashboard. Streams every step of the
// autonomous loop (selection, x402 payment, validation, feedback) to connected clients.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { DEMO_DOCUMENTS } from "@agora/shared/skills";
import { createOrchestrator } from "./core.js";

const PORT = process.env.ORCHESTRATOR_PORT || 4040;
const STEP_DELAY = Number(process.env.STEP_DELAY_MS || 600); // pacing for the live demo

const orch = createOrchestrator();
const sseClients = new Set();
const history = [];
let running = false;
let jobCounter = 0;

function broadcast(ev) {
  const stamped = { ...ev, ts: Date.now() };
  history.push(stamped);
  if (history.length > 2000) history.shift();
  const data = `data: ${JSON.stringify(stamped)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      /* dropped client */
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const app = express();
app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Current world state: meta + live agent snapshot from chain.
app.get("/api/state", async (_req, res) => {
  const agents = await orch.snapshot();
  res.json({
    network: orch.cfg.network,
    chainId: orch.cfg.chainId,
    explorer: orch.cfg.explorer,
    operator: orch.operator.address,
    contracts: orch.cfg.contracts,
    running,
    jobsRun: jobCounter,
    agents: agents.map((a) => ({
      agentId: a.agentId,
      name: a.name,
      description: a.description,
      endpoint: a.endpoint,
      priceLabel: a.priceLabel,
      wallet: a.wallet,
      walletUrl: a.walletUrl,
      reputation: a.reputation,
      validation: a.validation,
    })),
  });
});

// Server-Sent Events stream of orchestration events.
app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: "connected", ts: Date.now() })}\n\n`);
  // Replay recent history so a late-joining dashboard catches up.
  for (const ev of history.slice(-100)) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  sseClients.add(res);
  req.on("close", () => sseClients.delete(res));
});

// Kick off N autonomous jobs (non-blocking; progress streams over SSE).
app.post("/api/run", async (req, res) => {
  if (running) return res.status(409).json({ error: "already running" });
  const jobs = Math.min(Math.max(Number(req.body?.jobs) || 6, 1), 30);
  running = true;
  res.json({ started: true, jobs });

  (async () => {
    try {
      for (let i = 0; i < jobs; i++) {
        const doc = DEMO_DOCUMENTS[jobCounter % DEMO_DOCUMENTS.length];
        jobCounter++;
        await orch.runJob(jobCounter, doc, broadcast);
        await sleep(STEP_DELAY);
      }
      broadcast({ type: "run_complete", jobsRun: jobCounter });
    } catch (e) {
      broadcast({ type: "error", message: e.shortMessage || e.message });
    } finally {
      running = false;
    }
  })();
});

app.listen(PORT, () => {
  console.log(`Orchestrator API on :${PORT}`);
  console.log(`  network:  ${orch.cfg.network} (chainId ${orch.cfg.chainId})`);
  console.log(`  operator: ${orch.operator.address}`);
});
