// Wallet/key management for the demo. The operator (deployer) plays buyer + facilitator +
// validator; each agent gets its own generated wallet (gitignored demo.keys.json).
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getNetworkName } from "./runtime.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const KEYS_PATH = resolve(__dirname, "..", "..", "demo.keys.json");

// Well-known local hardhat account #0 (local testing only).
const LOCAL_OPERATOR = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

/** Operator key: hardhat #0 on localhost, the funded DEPLOYER on Fuji/mainnet. */
export function getOperatorKey() {
  if (getNetworkName() === "localhost") return LOCAL_OPERATOR;
  const k = process.env.DEPLOYER_PRIVATE_KEY;
  if (!k) throw new Error("DEPLOYER_PRIVATE_KEY required in .env");
  return k;
}

export function loadDemoKeys() {
  if (!existsSync(KEYS_PATH)) return { agents: {} };
  return JSON.parse(readFileSync(KEYS_PATH, "utf8"));
}

export function saveDemoKeys(keys) {
  writeFileSync(KEYS_PATH, JSON.stringify(keys, null, 2));
}

/** Get (or generate + persist) a wallet for an agent id. */
export function ensureAgentKey(agentId) {
  const keys = loadDemoKeys();
  if (!keys.agents[agentId]) {
    const pk = generatePrivateKey();
    keys.agents[agentId] = { privateKey: pk, address: privateKeyToAccount(pk).address };
    saveDemoKeys(keys);
  }
  return keys.agents[agentId];
}

export function getAgentKey(agentId) {
  const keys = loadDemoKeys();
  const a = keys.agents[agentId];
  if (!a) throw new Error(`No key for agent "${agentId}". Run scripts/setup-demo.mjs first.`);
  return a;
}
