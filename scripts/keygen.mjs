// Generates a fresh, dedicated Fuji testnet deployer wallet.
// The private key is written ONLY to .env (gitignored) — never committed, never logged in full.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, "..", ".env");

// Don't clobber an existing key.
if (existsSync(envPath) && /DEPLOYER_PRIVATE_KEY=0x[0-9a-fA-F]{64}/.test(readFileSync(envPath, "utf8"))) {
  const m = readFileSync(envPath, "utf8").match(/DEPLOYER_PRIVATE_KEY=(0x[0-9a-fA-F]{64})/);
  const acct = privateKeyToAccount(m[1]);
  console.log("A deployer wallet already exists in .env");
  console.log("Address:", acct.address);
  process.exit(0);
}

const pk = generatePrivateKey();
const account = privateKeyToAccount(pk);

const env = `# === Agentic Payments Speedrun — local secrets (gitignored) ===
# Dedicated Fuji TESTNET deployer wallet. Fund this address from the faucet.
DEPLOYER_PRIVATE_KEY=${pk}
DEPLOYER_ADDRESS=${account.address}

# Avalanche Fuji C-Chain
FUJI_RPC_URL=https://api.avax-test.network/ext/bc/C/rpc
FUJI_CHAIN_ID=43113

# Filled in after contract deployment:
MOCK_USDC_ADDRESS=
IDENTITY_REGISTRY_ADDRESS=
REPUTATION_REGISTRY_ADDRESS=
VALIDATION_REGISTRY_ADDRESS=

# Optional: Anthropic API key for the AI agents (no-human-in-the-loop reasoning)
ANTHROPIC_API_KEY=
`;

writeFileSync(envPath, env, { flag: "wx" });
console.log("\n  Fresh Fuji deployer wallet generated and saved to .env (gitignored).");
console.log("  ──────────────────────────────────────────────────────────────");
console.log("  FUND THIS ADDRESS:  " + account.address);
console.log("  ──────────────────────────────────────────────────────────────\n");
