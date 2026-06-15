// End-to-end x402 flow test against the local node + running facilitator.
// Proves: buyer signs EIP-3009 off-chain -> facilitator verifies -> facilitator settles -> seller paid.
import "dotenv/config";
import { getConfig, makePublicClient, makeWalletClient } from "@agora/shared/runtime";
import { buildPaymentRequirements, createPayment, networkForChain } from "@agora/shared/x402";

process.env.NETWORK = "localhost";
const FAC = "http://127.0.0.1:4020";

// Well-known local hardhat accounts (local testing only).
const OWNER = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // #0
const BUYER = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // #1
const SELLER_ADDR = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // #2

const cfg = getConfig();
const publicClient = makePublicClient();
const owner = makeWalletClient(OWNER);
const buyer = makeWalletClient(BUYER);

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
  console.log("  ok:", msg);
}

async function usdcBalance(addr) {
  return publicClient.readContract({
    address: cfg.contracts.MockUSDC,
    abi: cfg.abis.MockUSDC,
    functionName: "balanceOf",
    args: [addr],
  });
}

async function main() {
  console.log("x402 end-to-end flow test (localhost)\n");

  // 1. Fund the buyer with 50 USDC (owner mints).
  const fundHash = await owner.walletClient.writeContract({
    address: cfg.contracts.MockUSDC,
    abi: cfg.abis.MockUSDC,
    functionName: "mint",
    args: [buyer.account.address, 50_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: fundHash });
  console.log("Buyer funded with 50 USDC\n");

  const sellerBefore = await usdcBalance(SELLER_ADDR);

  // 2. Server builds PaymentRequirements (1 USDC to the seller).
  const requirement = buildPaymentRequirements({
    chainId: cfg.chainId,
    maxAmountRequired: 1_000_000n, // 1 USDC
    resource: "http://localhost:5001/summarize",
    description: "Test summarization service",
    payTo: SELLER_ADDR,
    asset: cfg.contracts.MockUSDC,
  });
  assert(requirement.network === networkForChain(cfg.chainId), "requirement network matches chain");

  // 3. Buyer signs the x402 payment (EIP-3009 authorization).
  const payment = await createPayment({
    walletClient: buyer.walletClient,
    account: buyer.account,
    chainId: cfg.chainId,
    requirement,
  });
  assert(payment.scheme === "exact", "payment uses the exact scheme");
  assert(!!payment.payload.signature, "payment is signed");

  // 4. Facilitator verifies.
  const vRes = await (
    await fetch(`${FAC}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentPayload: payment, paymentRequirements: requirement }),
    })
  ).json();
  console.log("verify ->", vRes);
  assert(vRes.isValid === true, "facilitator verifies the payment");
  assert(vRes.payer.toLowerCase() === buyer.account.address.toLowerCase(), "payer is the buyer");

  // 5. Facilitator settles on-chain.
  const sRes = await (
    await fetch(`${FAC}/settle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentPayload: payment, paymentRequirements: requirement }),
    })
  ).json();
  console.log("settle ->", sRes);
  assert(sRes.success === true, "facilitator settles the payment");
  assert(!!sRes.transaction, "settlement returns a tx hash");

  // 6. Seller received exactly 1 USDC.
  const sellerAfter = await usdcBalance(SELLER_ADDR);
  assert(sellerAfter - sellerBefore === 1_000_000n, "seller received exactly 1 USDC");

  // 7. Replay is rejected.
  const replay = await (
    await fetch(`${FAC}/settle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentPayload: payment, paymentRequirements: requirement }),
    })
  ).json();
  assert(replay.success !== true, "replayed payment is rejected");

  console.log("\nALL x402 FLOW ASSERTIONS PASSED");
}

main().catch((e) => {
  console.error("\n" + e.message);
  process.exit(1);
});
