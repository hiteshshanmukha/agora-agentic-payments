// Helpers for ERC-8004 agent registration files. Agents register an on-chain identity
// whose agentURI is a base64 data: URI holding this file, so the orchestrator can
// discover every agent — name, skill, endpoint, pricing — purely from chain state.

const DATA_PREFIX = "data:application/json;base64,";

export function buildRegistrationFile({ name, description, skill, endpoint, priceLabel, chainId, identityRegistry, agentId }) {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name,
    description,
    image: "",
    services: [{ name: "agora-marketplace", endpoint, skill, version: "1" }],
    skill,
    priceLabel,
    x402Support: true,
    active: true,
    registrations: agentId
      ? [{ agentId, agentRegistry: `eip155:${chainId}:${identityRegistry}` }]
      : [],
    supportedTrust: ["reputation", "validation"],
  };
}

export function toDataURI(obj) {
  return DATA_PREFIX + Buffer.from(JSON.stringify(obj)).toString("base64");
}

/** Parse an agentURI back into its registration file (data: URIs only, for this demo). */
export function parseAgentURI(uri) {
  if (typeof uri === "string" && uri.startsWith(DATA_PREFIX)) {
    try {
      return JSON.parse(Buffer.from(uri.slice(DATA_PREFIX.length), "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
  return null;
}
