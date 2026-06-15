// Shared runtime: resolves the active network, deployment addresses, ABIs, and
// builds viem public/wallet clients. Every service imports from here so they all
// agree on chain + contracts. Switch networks with the NETWORK env var.
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { fuji, avalanche } from "./chain.js";
import { loadDeployment, loadAbi } from "./contracts.js";

// Always load secrets from the repo-root .env, regardless of a service's working dir.
dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env") });

const localhost = defineChain({
  id: 31337,
  name: "Hardhat",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
  testnet: true,
});

const CHAINS = { fuji, avalanche, localhost };

export function getNetworkName() {
  return process.env.NETWORK || "fuji";
}

export function getChain(network = getNetworkName()) {
  const chain = CHAINS[network];
  if (!chain) throw new Error(`Unknown network "${network}" (use fuji | avalanche | localhost)`);
  return chain;
}

let _cache = null;

/** Load { network, chainId, chain, rpcUrl, contracts, abis }. */
export function getConfig() {
  if (_cache) return _cache;
  const network = getNetworkName();
  const chain = getChain(network);
  const deployment = loadDeployment(network);
  const abis = {
    MockUSDC: loadAbi("MockUSDC"),
    IdentityRegistry: loadAbi("IdentityRegistry"),
    ReputationRegistry: loadAbi("ReputationRegistry"),
    ValidationRegistry: loadAbi("ValidationRegistry"),
  };
  _cache = {
    network,
    chainId: chain.id,
    chain,
    rpcUrl: chain.rpcUrls.default.http[0],
    contracts: deployment.contracts,
    explorer: deployment.explorer,
    abis,
  };
  return _cache;
}

export function makePublicClient(network = getNetworkName()) {
  const chain = getChain(network);
  return createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0]) });
}

export function makeWalletClient(privateKey, network = getNetworkName()) {
  const chain = getChain(network);
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    walletClient: createWalletClient({ account, chain, transport: http(chain.rpcUrls.default.http[0]) }),
  };
}
