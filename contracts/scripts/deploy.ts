import { ethers, artifacts, network } from "hardhat";
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { resolve } from "path";

const SHARED = resolve(__dirname, "..", "..", "shared");
const ENV_PATH = resolve(__dirname, "..", "..", ".env");

function writeJson(path: string, obj: unknown) {
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(obj, null, 2));
}

function exportAbi(name: string) {
  const art = artifacts.readArtifactSync(name);
  writeJson(resolve(SHARED, "abis", `${name}.json`), art.abi);
}

/** Replace KEY=... lines in the repo-root .env without touching the private key. */
function patchEnv(updates: Record<string, string>) {
  if (!existsSync(ENV_PATH)) return;
  let env = readFileSync(ENV_PATH, "utf8");
  for (const [key, value] of Object.entries(updates)) {
    const line = `${key}=${value}`;
    env = new RegExp(`^${key}=.*$`, "m").test(env)
      ? env.replace(new RegExp(`^${key}=.*$`, "m"), line)
      : env + `\n${line}`;
  }
  writeFileSync(ENV_PATH, env);
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const bal = await ethers.provider.getBalance(deployer.address);
  console.log(`Deployer:  ${deployer.address}`);
  console.log(`Network:   ${network.name} (chainId ${net.chainId})`);
  console.log(`Balance:   ${ethers.formatEther(bal)} AVAX\n`);

  console.log("Deploying MockUSDC...");
  const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy(deployer.address);
  await usdc.waitForDeployment();

  console.log("Deploying IdentityRegistry...");
  const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();
  await identity.waitForDeployment();

  console.log("Deploying ReputationRegistry...");
  const reputation = await (await ethers.getContractFactory("ReputationRegistry")).deploy(
    await identity.getAddress()
  );
  await reputation.waitForDeployment();

  console.log("Deploying ValidationRegistry...");
  const validation = await (await ethers.getContractFactory("ValidationRegistry")).deploy(
    await identity.getAddress()
  );
  await validation.waitForDeployment();

  // Seed the deployer/operator with demo USDC (1,000,000 USDC).
  console.log("Minting demo USDC to deployer...");
  await (await usdc.mint(deployer.address, 1_000_000_000_000n)).wait();

  const deployment = {
    network: network.name,
    chainId: Number(net.chainId),
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    contracts: {
      MockUSDC: await usdc.getAddress(),
      IdentityRegistry: await identity.getAddress(),
      ReputationRegistry: await reputation.getAddress(),
      ValidationRegistry: await validation.getAddress(),
    },
    explorer:
      Number(net.chainId) === 43113 ? "https://testnet.snowtrace.io" : "https://snowtrace.io",
  };

  writeJson(resolve(SHARED, "deployments", `${network.name}.json`), deployment);
  ["MockUSDC", "IdentityRegistry", "ReputationRegistry", "ValidationRegistry"].forEach(exportAbi);

  patchEnv({
    MOCK_USDC_ADDRESS: deployment.contracts.MockUSDC,
    IDENTITY_REGISTRY_ADDRESS: deployment.contracts.IdentityRegistry,
    REPUTATION_REGISTRY_ADDRESS: deployment.contracts.ReputationRegistry,
    VALIDATION_REGISTRY_ADDRESS: deployment.contracts.ValidationRegistry,
  });

  console.log("\n=== Deployment complete ===");
  console.table(deployment.contracts);
  console.log(`\nSaved -> shared/deployments/${network.name}.json`);
  console.log("ABIs  -> shared/abis/*.json");
  console.log(".env  -> updated with contract addresses");
  if (Number(net.chainId) === 43113) {
    console.log("\nVerify on Snowtrace:");
    for (const [name, addr] of Object.entries(deployment.contracts)) {
      console.log(`  ${name}: ${deployment.explorer}/address/${addr}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
