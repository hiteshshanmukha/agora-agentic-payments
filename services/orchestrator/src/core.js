// The orchestrator's brain. For each job it: discovers agents from the Identity Registry,
// ranks them by on-chain reputation, hires the best via x402 (real USDC settlement),
// validates the delivered work, and writes feedback back to the Reputation Registry —
// closing the loop so future routing improves. Every step emits an event for the dashboard.
import { formatUnits, zeroHash } from "viem";
import { getConfig, makePublicClient, makeWalletClient } from "@agora/shared/runtime";
import { getOperatorKey } from "@agora/shared/keys";
import { fetchWithPayment } from "@agora/shared/x402";
import { judgeAnalysis } from "@agora/shared/skills";
import { parseAgentURI } from "@agora/shared/agentcard";
import { EXPLORER_TX, EXPLORER_ADDRESS } from "@agora/shared/chain";

export function createOrchestrator() {
  const cfg = getConfig();
  const publicClient = makePublicClient();
  const { account: operator, walletClient } = makeWalletClient(getOperatorKey());
  const clients = [operator.address]; // the orchestrator is the sole trusted reviewer
  const TAG = "quality";

  const read = (contract, functionName, args) =>
    publicClient.readContract({
      address: cfg.contracts[contract],
      abi: cfg.abis[contract],
      functionName,
      args,
    });

  const write = async (contract, functionName, args) => {
    const hash = await walletClient.writeContract({
      address: cfg.contracts[contract],
      abi: cfg.abis[contract],
      functionName,
      args,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  };

  const txUrl = (hash) => EXPLORER_TX(cfg.chainId, hash);
  const addrUrl = (a) => EXPLORER_ADDRESS(cfg.chainId, a);

  /** Discover every `analyze` agent purely from on-chain Identity Registry state. */
  async function discoverAgents() {
    const total = Number(await read("IdentityRegistry", "totalAgents", []));
    const agents = [];
    const seenWallets = new Set();
    for (let id = 1; id <= total; id++) {
      const uri = await read("IdentityRegistry", "tokenURI", [BigInt(id)]);
      const file = parseAgentURI(uri);
      if (!file || file.skill !== "analyze") continue;
      const [wallet, owner] = await Promise.all([
        read("IdentityRegistry", "getAgentWallet", [BigInt(id)]),
        read("IdentityRegistry", "ownerOf", [BigInt(id)]),
      ]);
      // Dedup: one entry per wallet (guards against accidental duplicate registrations).
      if (seenWallets.has(wallet.toLowerCase())) continue;
      seenWallets.add(wallet.toLowerCase());
      agents.push({
        agentId: id,
        name: file.name,
        description: file.description,
        endpoint: file.services?.[0]?.endpoint,
        priceLabel: file.priceLabel,
        wallet,
        owner,
        walletUrl: addrUrl(wallet),
      });
    }
    return agents;
  }

  async function getReputation(agentId) {
    const [count, value] = await read("ReputationRegistry", "getSummary", [
      BigInt(agentId),
      clients,
      TAG,
      "",
    ]);
    return {
      count: Number(count),
      score: Number(count) === 0 ? null : Number(formatUnits(value, 18)),
    };
  }

  async function getValidation(agentId) {
    const [count, avg] = await read("ValidationRegistry", "getSummary", [BigInt(agentId), [], ""]);
    return { count: Number(count), average: Number(avg) };
  }

  /** Enrich discovered agents with their current reputation + validation stats. */
  async function snapshot() {
    const agents = await discoverAgents();
    for (const a of agents) {
      a.reputation = await getReputation(a.agentId);
      a.validation = await getValidation(a.agentId);
    }
    return agents;
  }

  /**
   * Choose an agent: explore any unrated agent first (so everyone gets a fair trial),
   * then exploit the highest on-chain reputation.
   */
  function select(agents) {
    const unrated = agents.filter((a) => a.reputation.count === 0);
    if (unrated.length > 0) {
      return { agent: unrated[0], reason: `exploring unrated agent ${unrated[0].name}` };
    }
    const ranked = [...agents].sort((a, b) => b.reputation.score - a.reputation.score);
    return {
      agent: ranked[0],
      reason: `highest on-chain reputation (${ranked[0].reputation.score.toFixed(1)}/100)`,
    };
  }

  /** Run a single job end-to-end, emitting events along the way. */
  async function runJob(jobId, doc, emit) {
    emit({ type: "job_start", jobId, doc });

    const agents = await snapshot();
    emit({ type: "agents", jobId, agents: agents.map(publicView) });

    const { agent, reason } = select(agents);
    emit({ type: "selected", jobId, agentId: agent.agentId, name: agent.name, reason });

    // Hire + pay via x402 (the orchestrator signs EIP-3009; facilitator settles).
    let paymentInfo = null;
    const { response, settlement, requirement } = await fetchWithPayment(
      agent.endpoint,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: doc, validator: operator.address }),
      },
      {
        walletClient,
        account: operator,
        chainId: cfg.chainId,
        onPayment: ({ requirement }) => {
          paymentInfo = { amountUsdc: Number(requirement.maxAmountRequired) / 1e6, payTo: requirement.payTo };
        },
      }
    );
    const data = await response.json();
    emit({
      type: "payment",
      jobId,
      agentId: agent.agentId,
      name: agent.name,
      amountUsdc: paymentInfo?.amountUsdc,
      payTo: agent.wallet,
      tx: settlement?.transaction,
      txUrl: settlement?.transaction ? txUrl(settlement.transaction) : null,
    });
    emit({ type: "work", jobId, agentId: agent.agentId, name: agent.name, result: data.result });

    // Validate the delivered work (the orchestrator is the designated validator).
    const { score, reasons } = judgeAnalysis(doc, data.result);
    let validationTx = null;
    if (data.validationRequestHash) {
      try {
        validationTx = await write("ValidationRegistry", "validationResponse", [
          data.validationRequestHash,
          score,
          "",
          zeroHash,
          TAG,
        ]);
      } catch (e) {
        emit({ type: "warn", jobId, message: `validationResponse failed: ${e.shortMessage || e.message}` });
      }
    }
    emit({
      type: "validated",
      jobId,
      agentId: agent.agentId,
      name: agent.name,
      score,
      reasons,
      tx: validationTx,
      txUrl: validationTx ? txUrl(validationTx) : null,
    });

    // Write feedback back to the Reputation Registry.
    const feedbackTx = await write("ReputationRegistry", "giveFeedback", [
      BigInt(agent.agentId),
      BigInt(score),
      0,
      TAG,
      "",
      agent.endpoint || "",
      "",
      zeroHash,
    ]);
    emit({
      type: "feedback",
      jobId,
      agentId: agent.agentId,
      name: agent.name,
      score,
      tx: feedbackTx,
      txUrl: txUrl(feedbackTx),
    });

    emit({ type: "job_done", jobId, agentId: agent.agentId, name: agent.name, score });
    return { agentId: agent.agentId, name: agent.name, score };
  }

  function publicView(a) {
    return {
      agentId: a.agentId,
      name: a.name,
      description: a.description,
      endpoint: a.endpoint,
      priceLabel: a.priceLabel,
      wallet: a.wallet,
      walletUrl: a.walletUrl,
      reputation: a.reputation,
      validation: a.validation,
    };
  }

  return { cfg, operator, discoverAgents, snapshot, getReputation, runJob };
}
