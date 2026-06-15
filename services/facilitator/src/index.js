// x402 Facilitator — verifies and settles `exact`-scheme EIP-3009 payments on Avalanche.
// This is the only component that pays gas: it submits transferWithAuthorization on behalf
// of buyers, so agents and clients transact in pure USDC with no native-gas requirement.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { getConfig, makePublicClient, makeWalletClient } from "@agora/shared/runtime";
import { getOperatorKey } from "@agora/shared/keys";
import { verifyPayment, settlePayment, networkForChain } from "@agora/shared/x402";

const PORT = process.env.FACILITATOR_PORT || 4020;
// Gas-paying settlement wallet: explicit override, else the network operator
// (hardhat #0 on localhost, the funded DEPLOYER on Fuji/mainnet).
const KEY = process.env.FACILITATOR_PRIVATE_KEY || getOperatorKey();

const cfg = getConfig();
const publicClient = makePublicClient();
const { account, walletClient } = makeWalletClient(KEY);

const ctx = {
  publicClient,
  walletClient,
  mockUsdcAddress: cfg.contracts.MockUSDC,
  mockUsdcAbi: cfg.abis.MockUSDC,
  chainId: cfg.chainId,
};

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, facilitator: account.address }));

// Advertise supported (scheme, network) pairs — standard x402 facilitator endpoint.
app.get("/supported", (_req, res) => {
  res.json({ kinds: [{ x402Version: 1, scheme: "exact", network: networkForChain(cfg.chainId) }] });
});

// POST /verify { paymentPayload, paymentRequirements } -> { isValid, invalidReason, payer }
app.post("/verify", async (req, res) => {
  const { paymentPayload, paymentRequirements } = req.body || {};
  if (!paymentPayload || !paymentRequirements) {
    return res.status(400).json({ isValid: false, invalidReason: "missing_fields" });
  }
  const result = await verifyPayment({
    ...ctx,
    payment: paymentPayload,
    requirement: paymentRequirements,
  });
  res.json(result);
});

// POST /settle { paymentPayload, paymentRequirements } -> { success, transaction, network, payer }
app.post("/settle", async (req, res) => {
  const { paymentPayload, paymentRequirements } = req.body || {};
  if (!paymentPayload || !paymentRequirements) {
    return res.status(400).json({ success: false, error: "missing_fields" });
  }
  // Verify first; never settle an invalid payment.
  const check = await verifyPayment({ ...ctx, payment: paymentPayload, requirement: paymentRequirements });
  if (!check.isValid) return res.status(402).json({ success: false, error: check.invalidReason });

  try {
    const result = await settlePayment({
      ...ctx,
      payment: paymentPayload,
      requirement: paymentRequirements,
    });
    console.log(`settled ${paymentPayload.payload.authorization.value} units -> ${result.transaction}`);
    res.json(result);
  } catch (err) {
    console.error("settle error", err.shortMessage || err.message);
    res.status(500).json({ success: false, error: err.shortMessage || err.message });
  }
});

app.listen(PORT, () => {
  console.log(`x402 facilitator on :${PORT}`);
  console.log(`  network:     ${cfg.network} (chainId ${cfg.chainId})`);
  console.log(`  facilitator: ${account.address}`);
  console.log(`  USDC:        ${cfg.contracts.MockUSDC}`);
});
