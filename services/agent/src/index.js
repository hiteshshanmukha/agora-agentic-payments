// A specialist agent: registers an ERC-8004 identity, then serves an x402-gated /analyze.
// Run one per AGENT_ID (sage | scribe | quickbot). Quality is set by the roster tier, so
// reputation accrued on-chain genuinely reflects performance.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { getConfig, makePublicClient, makeWalletClient } from "@agora/shared/runtime";
import { paymentMiddleware } from "@agora/shared/x402";
import { analyze, SKILL } from "@agora/shared/skills";
import { analyzeWithAI } from "./ai.js";
import { agentById, priceAtomic } from "@agora/shared/roster";
import { getAgentKey, loadDemoKeys } from "@agora/shared/keys";
import { randomBytes } from "node:crypto";

const AGENT_ID = process.env.AGENT_ID;
const agent = agentById(AGENT_ID);
if (!agent) {
  console.error(`Set AGENT_ID to one of: sage | scribe | quickbot`);
  process.exit(1);
}

const FACILITATOR_URL = process.env.FACILITATOR_URL || "http://127.0.0.1:4020";
const cfg = getConfig();
const publicClient = makePublicClient();
const key = getAgentKey(AGENT_ID);
const { account, walletClient } = makeWalletClient(key.privateKey);
const PORT = agent.port;
const endpoint = `http://localhost:${PORT}/analyze`;
const price = priceAtomic(agent.priceUsdc);

/** Read this agent's on-chain identity (registered ahead of time by `npm run setup`). */
function getMyAgentId() {
  const reg = loadDemoKeys().agents[AGENT_ID]?.registrations?.[cfg.network];
  if (!reg) {
    console.error(`Agent "${AGENT_ID}" is not registered on ${cfg.network}.`);
    console.error(`Run:  NETWORK=${cfg.network} npm run setup`);
    process.exit(1);
  }
  return reg;
}

let myAgentId;

/** Per ERC-8004, the agent requests independent validation of its delivered work.
 *  Waits for confirmation so the request is on-chain before the validator responds. */
async function requestValidation(validator) {
  const requestHash = `0x${randomBytes(32).toString("hex")}`;
  const hash = await walletClient.writeContract({
    address: cfg.contracts.ValidationRegistry,
    abi: cfg.abis.ValidationRegistry,
    functionName: "validationRequest",
    args: [validator, BigInt(myAgentId), "", requestHash],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return requestHash;
}

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, agent: agent.name }));

// Public agent card — what this agent offers.
app.get("/info", (_req, res) => {
  res.json({
    id: agent.id,
    name: agent.name,
    skill: SKILL,
    tier: agent.tier,
    priceUsdc: agent.priceUsdc,
    wallet: account.address,
    endpoint,
  });
});

// Paid endpoint: x402 middleware verifies + settles, then we do the work.
app.post(
  "/analyze",
  paymentMiddleware({
    facilitatorUrl: FACILITATOR_URL,
    chainId: cfg.chainId,
    asset: cfg.contracts.MockUSDC,
    payTo: account.address,
    price,
    description: `${agent.name} — document analysis (${agent.tier} tier)`,
  }),
  async (req, res) => {
    const text = req.body?.text || "";
    const validator = req.body?.validator;

    // Real Claude analysis when enabled; deterministic fallback otherwise (and on any error).
    let result;
    if (process.env.USE_AI === "true" && process.env.ANTHROPIC_API_KEY) {
      try {
        result = await analyzeWithAI(text, agent.tier, process.env.ANTHROPIC_API_KEY);
      } catch (e) {
        console.warn("AI fallback:", e.message);
        result = analyze(text, agent.tier);
      }
    } else {
      result = analyze(text, agent.tier);
    }

    // Open an on-chain validation request so the client (validator) can attest to the work.
    let validationRequestHash = null;
    if (validator) {
      try {
        validationRequestHash = await requestValidation(validator);
      } catch (e) {
        console.warn("validationRequest failed:", e.shortMessage || e.message);
      }
    }

    res.json({
      agent: agent.name,
      agentId: myAgentId,
      paidBy: req.x402?.payer,
      settlementTx: req.x402?.settlement?.transaction,
      validationRequestHash,
      result,
    });
  }
);

myAgentId = getMyAgentId();
app.listen(PORT, () => {
  console.log(`\nAgent "${agent.name}" (${agent.tier}) on :${PORT}  [agentId ${myAgentId}]`);
  console.log(`  wallet:  ${account.address}`);
  console.log(`  price:   ${agent.priceUsdc} USDC/call`);
  console.log(`  paid endpoint: POST ${endpoint}`);
});
