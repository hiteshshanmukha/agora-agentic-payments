// Runs the autonomous marketplace loop from the terminal and prints a live trace +
// final reputation leaderboard. Great for verifying the whole system end-to-end.
import "dotenv/config";
import { DEMO_DOCUMENTS } from "@agora/shared/skills";
import { createOrchestrator } from "./core.js";

const NUM_JOBS = Number(process.env.JOBS || 6);

function pretty(ev) {
  switch (ev.type) {
    case "job_start":
      return `\n── Job ${ev.jobId} ────────────────────────────────────────────\n  "${ev.doc.slice(0, 70)}…"`;
    case "selected":
      return `  ▸ selected ${ev.name} (#${ev.agentId}) — ${ev.reason}`;
    case "payment":
      return `  $ paid ${ev.amountUsdc} USDC -> ${ev.name}  tx ${ev.tx?.slice(0, 14)}…`;
    case "validated":
      return `  ✓ validated ${ev.name}: score ${ev.score}/100  [${ev.reasons?.join("; ")}]`;
    case "feedback":
      return `  ★ feedback written for ${ev.name}: ${ev.score}/100  tx ${ev.tx?.slice(0, 14)}…`;
    case "warn":
      return `  ! ${ev.message}`;
    default:
      return null;
  }
}

async function main() {
  const orch = createOrchestrator();
  console.log(`Orchestrator (buyer/validator): ${orch.operator.address}`);
  console.log(`Network: ${orch.cfg.network} (chainId ${orch.cfg.chainId})`);

  const emit = (ev) => {
    const line = pretty(ev);
    if (line) console.log(line);
  };

  for (let i = 1; i <= NUM_JOBS; i++) {
    const doc = DEMO_DOCUMENTS[(i - 1) % DEMO_DOCUMENTS.length];
    await orch.runJob(i, doc, emit);
  }

  console.log("\n══ Final reputation leaderboard ══════════════════════════");
  const agents = await orch.snapshot();
  agents
    .sort((a, b) => (b.reputation.score ?? -1) - (a.reputation.score ?? -1))
    .forEach((a, i) => {
      const rep = a.reputation.score === null ? "unrated" : `${a.reputation.score.toFixed(1)}/100`;
      console.log(
        `  ${i + 1}. ${a.name.padEnd(16)} reputation ${rep.padEnd(12)} (${a.reputation.count} reviews, ${a.validation.count} validations, avg ${a.validation.average})`
      );
    });
}

main().catch((e) => {
  console.error("\nERROR:", e.shortMessage || e.message);
  console.error(e.stack);
  process.exit(1);
});
