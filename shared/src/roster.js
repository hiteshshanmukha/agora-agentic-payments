// The demo marketplace: three agents offering the same `analyze` skill at different
// quality tiers and prices. Cheapest is worst — only on-chain reputation reveals true
// value, which is exactly what the orchestrator learns to exploit.
export const AGENT_ROSTER = [
  {
    id: "sage",
    name: "Sage Analytics",
    tier: "high",
    port: 5001,
    priceUsdc: 0.02,
    blurb: "Premium deep document analysis. Thorough and accurate.",
  },
  {
    id: "scribe",
    name: "Scribe",
    tier: "medium",
    port: 5002,
    priceUsdc: 0.012,
    blurb: "Balanced everyday analysis at a fair price.",
  },
  {
    id: "quickbot",
    name: "QuickBot",
    tier: "low",
    port: 5003,
    priceUsdc: 0.004,
    blurb: "Cheap and fast. Accuracy not guaranteed.",
  },
];

export const agentById = (id) => AGENT_ROSTER.find((a) => a.id === id);

/** USDC has 6 decimals. */
export const priceAtomic = (usdc) => BigInt(Math.round(usdc * 1_000_000));
