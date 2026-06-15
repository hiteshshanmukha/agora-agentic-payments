// A spec-faithful x402 implementation for Avalanche, using the `exact` scheme on EVM
// (EIP-3009 TransferWithAuthorization). Header conventions follow coinbase/x402 v1:
//   - 402 body: { x402Version, error, accepts: [PaymentRequirements] }
//   - request:  `X-PAYMENT` header = base64(JSON PaymentPayload)
//   - response: `X-PAYMENT-RESPONSE` header = base64(JSON settlement result)
// The facilitator exposes /verify and /settle with the same payload shapes, so this
// interoperates with standard x402 clients while running on a custom chain + token.
import { randomBytes } from "node:crypto";

export const X402_VERSION = 1;

const NETWORK_BY_CHAIN = { 43113: "avalanche-fuji", 43114: "avalanche", 31337: "localhost" };
const CHAIN_BY_NETWORK = { "avalanche-fuji": 43113, avalanche: 43114, localhost: 31337 };

export const networkForChain = (chainId) => NETWORK_BY_CHAIN[chainId] ?? `eip155:${chainId}`;
export const chainForNetwork = (network) => CHAIN_BY_NETWORK[network];

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

/** Build a PaymentRequirements object (one entry of the 402 `accepts` array). */
export function buildPaymentRequirements({
  scheme = "exact",
  chainId,
  maxAmountRequired,
  resource,
  description = "",
  payTo,
  asset,
  assetName = "USD Coin",
  assetVersion = "2",
  maxTimeoutSeconds = 120,
  mimeType = "application/json",
}) {
  return {
    scheme,
    network: networkForChain(chainId),
    maxAmountRequired: String(maxAmountRequired),
    resource,
    description,
    mimeType,
    payTo,
    maxTimeoutSeconds,
    asset,
    extra: { name: assetName, version: assetVersion },
  };
}

/** The full 402 response body. */
export function paymentRequiredBody(accepts, error = "X-PAYMENT header is required") {
  return { x402Version: X402_VERSION, error, accepts: Array.isArray(accepts) ? accepts : [accepts] };
}

function typedData(chainId, requirement, authorization) {
  return {
    domain: {
      name: requirement.extra.name,
      version: requirement.extra.version,
      chainId,
      verifyingContract: requirement.asset,
    },
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: authorization,
  };
}

/**
 * CLIENT — sign an EIP-3009 authorization for a chosen requirement and return the
 * PaymentPayload that goes (base64-encoded) in the `X-PAYMENT` header.
 */
export async function createPayment({ walletClient, account, chainId, requirement, validForSeconds = 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: account.address ?? account,
    to: requirement.payTo,
    value: BigInt(requirement.maxAmountRequired),
    validAfter: 0n,
    validBefore: BigInt(now + validForSeconds),
    nonce: `0x${randomBytes(32).toString("hex")}`,
  };
  const signature = await walletClient.signTypedData({
    account,
    ...typedData(chainId, requirement, authorization),
  });
  return {
    x402Version: X402_VERSION,
    scheme: requirement.scheme,
    network: requirement.network,
    payload: {
      signature,
      authorization: {
        from: authorization.from,
        to: authorization.to,
        value: authorization.value.toString(),
        validAfter: authorization.validAfter.toString(),
        validBefore: authorization.validBefore.toString(),
        nonce: authorization.nonce,
      },
    },
  };
}

export const encodePaymentHeader = (payment) =>
  Buffer.from(JSON.stringify(payment)).toString("base64");

export const decodePaymentHeader = (header) =>
  JSON.parse(Buffer.from(header, "base64").toString("utf8"));

export const encodeSettlementHeader = (result) =>
  Buffer.from(JSON.stringify(result)).toString("base64");

function authToBigInts(a) {
  return {
    from: a.from,
    to: a.to,
    value: BigInt(a.value),
    validAfter: BigInt(a.validAfter),
    validBefore: BigInt(a.validBefore),
    nonce: a.nonce,
  };
}

/**
 * FACILITATOR — verify a payment without settling. Mirrors POST /verify.
 * Returns { isValid, invalidReason, payer }.
 */
export async function verifyPayment({ publicClient, mockUsdcAddress, mockUsdcAbi, payment, requirement, chainId }) {
  try {
    if (payment.scheme !== requirement.scheme) return invalid("scheme_mismatch");
    if (payment.network !== requirement.network) return invalid("network_mismatch");

    const a = authToBigInts(payment.payload.authorization);
    const now = BigInt(Math.floor(Date.now() / 1000));

    if (a.to.toLowerCase() !== requirement.payTo.toLowerCase()) return invalid("wrong_recipient");
    if (a.value < BigInt(requirement.maxAmountRequired)) return invalid("insufficient_value");
    if (a.validBefore <= now) return invalid("authorization_expired");
    if (a.validAfter >= now) return invalid("authorization_not_yet_valid");

    // Signature valid for `from` (supports EOA + ERC-1271 via the node).
    const ok = await publicClient.verifyTypedData({
      address: a.from,
      ...typedData(chainId, requirement, a),
      signature: payment.payload.signature,
    });
    if (!ok) return invalid("invalid_signature");

    // Nonce not already used.
    const used = await publicClient.readContract({
      address: mockUsdcAddress,
      abi: mockUsdcAbi,
      functionName: "authorizationState",
      args: [a.from, a.nonce],
    });
    if (used) return invalid("authorization_used");

    // Payer has the balance.
    const bal = await publicClient.readContract({
      address: mockUsdcAddress,
      abi: mockUsdcAbi,
      functionName: "balanceOf",
      args: [a.from],
    });
    if (bal < a.value) return invalid("insufficient_balance");

    return { isValid: true, invalidReason: null, payer: a.from };
  } catch (err) {
    return invalid(`verify_error: ${err.shortMessage || err.message}`);
  }
}

/**
 * FACILITATOR — settle on-chain by submitting transferWithAuthorization. Mirrors POST /settle.
 * Returns { success, transaction, network, payer }.
 */
export async function settlePayment({ walletClient, publicClient, mockUsdcAddress, mockUsdcAbi, payment, requirement }) {
  const a = authToBigInts(payment.payload.authorization);
  const hash = await walletClient.writeContract({
    address: mockUsdcAddress,
    abi: mockUsdcAbi,
    functionName: "transferWithAuthorization",
    args: [a.from, a.to, a.value, a.validAfter, a.validBefore, a.nonce, payment.payload.signature],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return {
    success: receipt.status === "success",
    transaction: hash,
    network: payment.network,
    payer: a.from,
  };
}

function invalid(reason) {
  return { isValid: false, invalidReason: reason, payer: null };
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

/**
 * SERVER — Express middleware that gates a route behind x402.
 * No `X-PAYMENT` -> 402 with PaymentRequirements. With a valid payment, it verifies +
 * settles via the facilitator (so the agent is paid before doing the work), attaches
 * `X-PAYMENT-RESPONSE`, and stashes req.x402 = { payer, settlement, requirement }.
 */
export function paymentMiddleware({ facilitatorUrl, chainId, asset, payTo, price, description = "", assetName, assetVersion }) {
  return async (req, res, next) => {
    const resource = `${req.protocol}://${req.get("host")}${req.originalUrl}`;
    const requirement = buildPaymentRequirements({
      chainId,
      maxAmountRequired: price,
      resource,
      description,
      payTo,
      asset,
      ...(assetName ? { assetName } : {}),
      ...(assetVersion ? { assetVersion } : {}),
    });

    const header = req.header("X-PAYMENT");
    if (!header) return res.status(402).json(paymentRequiredBody([requirement]));

    let payment;
    try {
      payment = decodePaymentHeader(header);
    } catch {
      return res.status(402).json(paymentRequiredBody([requirement], "malformed X-PAYMENT header"));
    }

    const verifyRes = await postJson(`${facilitatorUrl}/verify`, {
      paymentPayload: payment,
      paymentRequirements: requirement,
    });
    if (!verifyRes.isValid) {
      return res.status(402).json(paymentRequiredBody([requirement], verifyRes.invalidReason || "verification failed"));
    }

    const settleRes = await postJson(`${facilitatorUrl}/settle`, {
      paymentPayload: payment,
      paymentRequirements: requirement,
    });
    if (!settleRes.success) {
      return res.status(402).json(paymentRequiredBody([requirement], settleRes.error || "settlement failed"));
    }

    res.setHeader("X-PAYMENT-RESPONSE", encodeSettlementHeader(settleRes));
    req.x402 = { payer: verifyRes.payer, settlement: settleRes, requirement };
    next();
  };
}

/**
 * CLIENT — fetch wrapper that auto-pays on 402. On a 402 it reads `accepts`, signs the
 * first requirement with EIP-3009, retries with the `X-PAYMENT` header, and returns the
 * final Response plus the decoded settlement.
 */
export async function fetchWithPayment(url, options, { walletClient, account, chainId, onPayment } = {}) {
  const first = await fetch(url, options);
  if (first.status !== 402) return { response: first, paid: false };

  const body = await first.json();
  const requirement = body.accepts?.[0];
  if (!requirement) throw new Error("402 response had no accepts[] requirements");

  const payment = await createPayment({ walletClient, account, chainId, requirement });
  if (onPayment) onPayment({ requirement, payment });

  const headers = { ...(options?.headers || {}), "X-PAYMENT": encodePaymentHeader(payment) };
  const second = await fetch(url, { ...options, headers });

  let settlement = null;
  const respHeader = second.headers.get("X-PAYMENT-RESPONSE");
  if (respHeader) {
    try {
      settlement = JSON.parse(Buffer.from(respHeader, "base64").toString("utf8"));
    } catch {
      /* ignore */
    }
  }
  return { response: second, paid: true, requirement, settlement };
}
