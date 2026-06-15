// Optional: power an agent's analysis with a real Claude model. Enabled per-agent with
// USE_AI=true + ANTHROPIC_API_KEY. Tier-specific prompts keep quality differentiated so
// reputation still separates the agents. Any failure falls back to the deterministic skill.
const MODEL = process.env.AI_MODEL || "claude-haiku-4-5-20251001";

const TIER_SYSTEM = {
  high: "You are a meticulous senior analyst. Read carefully and produce a thorough, accurate analysis.",
  medium: "You are a competent analyst. Produce a brief, reasonable analysis.",
  low: "You are a careless intern in a hurry. Skim and give a minimal, low-effort answer.",
};

function askFor(tier) {
  if (tier === "low") {
    return 'Return ONLY JSON: {"summary":"<at most 8 words>","keyPoints":[],"sentiment":"<positive|negative|neutral>"}';
  }
  const n = tier === "high" ? 4 : 2;
  return `Return ONLY JSON: {"summary":"<1-2 sentence summary>","keyPoints":[${n} short phrases],"sentiment":"positive|negative|neutral"}`;
}

export async function analyzeWithAI(text, tier, apiKey) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 400,
      system: TIER_SYSTEM[tier] || TIER_SYSTEM.medium,
      messages: [{ role: "user", content: `${askFor(tier)}\n\nTEXT:\n${text}` }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}`);
  const data = await res.json();
  const out = data.content?.[0]?.text || "";
  const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  return {
    summary: String(json.summary || ""),
    keyPoints: Array.isArray(json.keyPoints) ? json.keyPoints : [],
    sentiment: json.sentiment || "neutral",
    tier,
    ai: true,
  };
}
