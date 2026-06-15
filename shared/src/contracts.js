import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Load deployed addresses for a network ("fuji" | "avalanche"). */
export function loadDeployment(network = "fuji") {
  return loadJson(resolve(root, "deployments", `${network}.json`));
}

/** Load a contract ABI by name. */
export function loadAbi(name) {
  return loadJson(resolve(root, "abis", `${name}.json`));
}

export const CONTRACT_NAMES = [
  "MockUSDC",
  "IdentityRegistry",
  "ReputationRegistry",
  "ValidationRegistry",
];
