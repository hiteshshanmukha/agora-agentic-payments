// One command to run the whole Agora stack: facilitator + 3 agents + orchestrator.
// Usage:  NETWORK=fuji node scripts/launch.mjs   (or NETWORK=localhost)
// The dashboard runs separately:  npm run dev  (in web/)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const NETWORK = process.env.NETWORK || "fuji";

const COLORS = ["36", "32", "33", "35", "34", "31"];
let ci = 0;

function run(label, cwd, env = {}) {
  const color = COLORS[ci++ % COLORS.length];
  const child = spawn(process.execPath, ["src/index.js"], {
    cwd: resolve(root, cwd),
    env: { ...process.env, NETWORK, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const prefix = `\x1b[${color}m[${label}]\x1b[0m`;
  const pipe = (stream) =>
    stream.on("data", (d) =>
      d.toString().split("\n").filter(Boolean).forEach((l) => console.log(`${prefix} ${l}`))
    );
  pipe(child.stdout);
  pipe(child.stderr);
  child.on("exit", (code) => console.log(`${prefix} exited (${code})`));
  return child;
}

console.log(`\nLaunching Agora on "${NETWORK}"…\n`);

const facilitator = run("facilitator", "services/facilitator");

// Give the facilitator a moment, then start agents + orchestrator.
setTimeout(() => {
  run("sage", "services/agent", { AGENT_ID: "sage" });
  run("scribe", "services/agent", { AGENT_ID: "scribe" });
  run("quickbot", "services/agent", { AGENT_ID: "quickbot" });
  setTimeout(() => run("orchestrator", "services/orchestrator"), 2500);
}, 1200);

const shutdown = () => {
  console.log("\nShutting down…");
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
