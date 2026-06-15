// The actual "work" specialist agents perform: document analysis (summary + key points +
// sentiment). Quality varies by tier so on-chain reputation becomes meaningful and the
// orchestrator visibly learns to route to better agents. Fully deterministic — no API key
// required — but each agent can be upgraded to a real LLM via services/agent (USE_AI).

const STOPWORDS = new Set(
  ("the a an and or but if then else for to of in on at by with from as is are was were be been being this that these those it its their our your his her them they we you i he she him me my mine not no so very can will just also into over under more most less than too about after before our".split(
    " "
  ))
);

const POSITIVE = new Set(
  "great excellent amazing love loved wonderful fantastic good best brilliant outstanding superb happy delighted reliable fast helpful impressive perfect smooth efficient affordable recommend recommended satisfied pleased awesome flawless intuitive".split(
    " "
  )
);
const NEGATIVE = new Set(
  "bad terrible awful hate hated horrible worst poor broken slow buggy crash crashes useless disappointed disappointing unreliable frustrating expensive confusing laggy refund unacceptable annoying glitch glitches failed fails defective".split(
    " "
  )
);

export const SKILL = "analyze";

const tokenize = (t) => (t.toLowerCase().match(/[a-z']+/g) || []);
const sentences = (t) => t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export function keyTerms(text, n = 6) {
  const freq = new Map();
  for (const w of tokenize(text)) {
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}

export function sentimentScore(text) {
  let s = 0;
  for (const w of tokenize(text)) {
    if (POSITIVE.has(w)) s += 1;
    if (NEGATIVE.has(w)) s -= 1;
  }
  return s;
}

export function groundTruthSentiment(text) {
  const s = sentimentScore(text);
  return s > 0 ? "positive" : s < 0 ? "negative" : "neutral";
}

function topSentences(text, count) {
  const terms = new Set(keyTerms(text, 8));
  return sentences(text)
    .map((s) => ({ s, score: tokenize(s).filter((w) => terms.has(w)).length }))
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.s);
}

/**
 * Produce an analysis at a given quality tier ("high" | "medium" | "low").
 * Higher tiers cover more key points and report sentiment accurately.
 */
export function analyze(text, tier = "high") {
  const truth = groundTruthSentiment(text);
  if (tier === "low") {
    // Hasty + sloppy: a truncated first sentence, no key points, sentiment guess.
    const first = sentences(text)[0] || text;
    return {
      summary: first.slice(0, 60) + (first.length > 60 ? "…" : ""),
      keyPoints: [],
      sentiment: "neutral",
      tier,
    };
  }
  if (tier === "medium") {
    return {
      summary: topSentences(text, 1).join(" "),
      keyPoints: keyTerms(text, 2),
      sentiment: truth,
      tier,
    };
  }
  // high
  return {
    summary: topSentences(text, 2).join(" "),
    keyPoints: keyTerms(text, 4),
    sentiment: truth,
    tier,
  };
}

/**
 * JUDGE — the orchestrator's deterministic validator. Scores an analysis 0-100 by
 * key-term coverage, sentiment correctness, and summary adequacy. Returns { score, reasons }.
 */
export function judgeAnalysis(text, output) {
  const reasons = [];
  const truthTerms = keyTerms(text, 5);
  const haystack = `${output?.summary || ""} ${(output?.keyPoints || []).join(" ")}`.toLowerCase();
  const covered = truthTerms.filter((t) => haystack.includes(t)).length;
  const coverage = truthTerms.length ? covered / truthTerms.length : 0;
  const coveragePts = Math.round(coverage * 60);
  reasons.push(`coverage ${covered}/${truthTerms.length} key terms (+${coveragePts})`);

  const truth = groundTruthSentiment(text);
  const sentimentPts = output?.sentiment === truth ? 25 : 0;
  reasons.push(`sentiment ${output?.sentiment} vs ${truth} (+${sentimentPts})`);

  const len = (output?.summary || "").length;
  const summaryPts = len >= 40 && len <= 400 ? 15 : len > 0 ? 6 : 0;
  reasons.push(`summary length ${len} (+${summaryPts})`);

  const score = Math.max(0, Math.min(100, coveragePts + sentimentPts + summaryPts));
  return { score, reasons };
}

/** A small built-in corpus of analysis jobs for the autonomous demo. */
export const DEMO_DOCUMENTS = [
  "The new Avalanche subnet upgrade is excellent. Transaction finality is incredibly fast and the developer tooling feels intuitive and reliable. Builders will love how smooth the deployment process has become.",
  "Honestly the mobile app update was terrible. It crashes constantly, the new layout is confusing, and customer support was unhelpful and slow. I am frustrated and want a refund.",
  "The quarterly earnings were mixed. Revenue grew steadily and the cloud division was impressive, but margins were disappointing and the outlook remains uncertain for the hardware segment.",
  "This wireless headphone is fantastic. The battery life is outstanding, noise cancellation is superb, and the sound is rich and balanced. Easily the best purchase I made this year.",
  "The restaurant was a disappointment. The food was bland, the service was slow, and the prices were unacceptable for such poor quality. We will not be returning.",
  "The electric vehicle delivers great range and efficient charging. The interior is comfortable and the software is reliable, though the infotainment can feel laggy at times.",
];
