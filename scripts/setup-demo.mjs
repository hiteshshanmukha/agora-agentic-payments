// Prepares the demo on a given network: generates agent wallets (gitignored), funds each
// with native gas from the operator, and registers each agent's ERC-8004 identity
// SEQUENTIALLY (no races). Run once per network before starting the agents.
//   NETWORK=fuji node scripts/setup-demo.mjs
import "dotenv/config";
import { parseEther, formatEther, decodeEventLog } from "viem";
import { getConfig, makePublicClient, makeWalletClient, getNetworkName } from "@agora/shared/runtime";
import { AGENT_ROSTER } from "@agora/shared/roster";
import { ensureAgentKey, getOperatorKey, loadDemoKeys, saveDemoKeys } from "@agora/shared/keys";
import { buildRegistrationFile, toDataURI } from "@agora/shared/agentcard";
import { SKILL } from "@agora/shared/skills";

const network = getNetworkName();
const cfg = getConfig();
const publicClient = makePublicClient();
const { account: operator, walletClient } = makeWalletClient(getOperatorKey());

// Gas top-up per agent (enough for identity registration + a few validation txs).
// Kept lean on Fuji so a single 0.5 AVAX faucet drip covers deploy + all agents.
const GAS_FUNDING = network === "localhost" ? parseEther("10") : parseEther("0.04");
const MIN_BALANCE = network === "localhost" ? parseEther("1") : parseEther("0.02");

async function fundAgent(a) {
  const key = ensureAgentKey(a.id);
  const bal = await publicClient.getBalance({ address: key.address });
  process.stdout.write(`\nAgent ${a.name.padEnd(16)} ${key.address}  (${formatEther(bal)} AVAX)`);
  if (bal < MIN_BALANCE) {
    const hash = await walletClient.sendTransaction({ to: key.address, value: GAS_FUNDING });
    await publicClient.waitForTransactionReceipt({ hash });
    const nb = await publicClient.getBalance({ address: key.address });
    process.stdout.write(`  -> funded to ${formatEther(nb)} AVAX`);
  } else {
    process.stdout.write("  (funded)");
  }
  return key;
}

/** Register the agent's identity from its own wallet (so it owns its identity). Idempotent. */
async function registerAgent(a, key) {
  const keys = loadDemoKeys();
  const existing = keys.agents[a.id].registrations?.[network];
  if (existing) {
    process.stdout.write(`  [agentId ${existing}]`);
    return;
  }
  const endpoint = `http://localhost:${a.port}/analyze`;
  const uri = toDataURI(
    buildRegistrationFile({
      name: a.name,
      description: a.blurb,
      skill: SKILL,
      endpoint,
      priceLabel: `${a.priceUsdc} USDC / call`,
      chainId: cfg.chainId,
      identityRegistry: cfg.contracts.IdentityRegistry,
    })
  );
  const agentWallet = makeWalletClient(key.privateKey);
  const hash = await agentWallet.walletClient.writeContract({
    address: cfg.contracts.IdentityRegistry,
    abi: cfg.abis.IdentityRegistry,
    functionName: "register",
    args: [uri],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  let agentId;
  for (const log of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi: cfg.abis.IdentityRegistry, ...log });
      if (ev.eventName === "Registered") agentId = Number(ev.args.agentId);
    } catch {
      /* not our event */
    }
  }
  const fresh = loadDemoKeys();
  fresh.agents[a.id].registrations = { ...(fresh.agents[a.id].registrations || {}), [network]: agentId };
  saveDemoKeys(fresh);
  process.stdout.write(`  -> registered as agentId ${agentId}`);
}

async function main() {
  console.log(`Setting up demo on ${network} (chainId ${cfg.chainId})\n`);

  const opBal = await publicClient.getBalance({ address: operator.address });
  console.log(`Operator ${operator.address}`);
  console.log(`  balance: ${formatEther(opBal)} AVAX`);
  if (opBal === 0n) {
    console.error("\nOperator has no gas. Fund it from the faucet before continuing.");
    process.exit(1);
  }

  // Sequential: fund then register each agent (prevents registration races).
  for (const a of AGENT_ROSTER) {
    const key = await fundAgent(a);
    await registerAgent(a, key);
  }

  const usdc = await publicClient.readContract({
    address: cfg.contracts.MockUSDC,
    abi: cfg.abis.MockUSDC,
    functionName: "balanceOf",
    args: [operator.address],
  });
  console.log(`\n\nOperator/buyer USDC balance: ${(Number(usdc) / 1e6).toLocaleString()} USDC`);
  console.log("\nSetup complete. Start the facilitator + agents next.");
}

main().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
