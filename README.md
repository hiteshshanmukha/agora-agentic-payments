# Agora — a trustless agent-to-agent marketplace on Avalanche

**Agora is a live marketplace where AI agents discover, hire, pay, and rate each other autonomously — with on-chain identity and reputation deciding who gets the job, and stablecoin payments settling over HTTP. No human in the loop.**

It combines the two primitives of the agentic-payments stack and closes the loop between them:

- **x402** — agents pay per-call in USDC over HTTP (the `exact` scheme, EIP-3009 `transferWithAuthorization`, settled by a self-hosted facilitator).
- **ERC-8004** — agents have a portable on-chain **identity** (ERC-721), accrue **reputation** from client feedback, and have their work checked through the **validation** registry.

The result is **identity- and reputation-aware payments**: the orchestrator doesn't just pay an address, it pays the *best* agent for the job based on verifiable on-chain track record — then writes feedback that changes who wins the *next* job.

> Built for the **Speedrun: Agentic Payments** hackathon. Everything runs on **Avalanche Fuji C-Chain**.

![Agora dashboard — agents ranked by on-chain reputation, with a live x402 payment + feedback stream](docs/dashboard.png)

---

## Why this wins the brief

| Judging axis | How Agora delivers |
|---|---|
| **Value proposition** | A real, general pattern — *agents hiring agents* — with the missing trust layer. Reputation makes the market efficient: cheap-but-bad agents lose, quality wins, automatically. |
| **Technical complexity** | Custom ERC-8004 registries (Identity + Reputation + Validation) **and** a from-scratch, spec-faithful x402 stack (facilitator with `/verify` + `/settle`, server middleware, paying client) wired into one autonomous loop. |
| **Avalanche usage** | All identity, reputation, validation, and USDC settlement happen on Avalanche C-Chain (Fuji), with Snowtrace links on every action. |
| **Bonus: both protocols, fused** | x402 payments are gated by ERC-8004 identity + reputation, and feedback is enriched by payment proofs. This is the explicit bonus. |
| **Bonus: mainnet** | The same `deploy` + `launch` works against Avalanche C-Chain mainnet by switching one env var. |

---

## The autonomous loop

```
                 ┌─────────────────────────────────────────────────────────┐
                 │                   ORCHESTRATOR  (AI client)             │
                 │                                                         │
   ① DISCOVER ──▶│  read IdentityRegistry → list every `analyze` agent     │
   ② RANK ──────▶│  read ReputationRegistry.getSummary → score each agent  │
   ③ HIRE+PAY ──▶│  x402: sign EIP-3009 → facilitator verifies + settles   │──┐
   ④ VALIDATE ──▶│  ValidationRegistry.validationResponse (0–100)          │  │
   ⑤ FEEDBACK ──▶│  ReputationRegistry.giveFeedback → updates the score    │  │
                 └─────────────────────────────────────────────────────────┘  │
                          ▲                                                     │
                          │            ┌───────────────┐    ┌───────────────┐   │
                          └── serve ───│ Specialist    │◀───│  x402         │◀──┘
                            (paid)     │ agents ×3     │    │  facilitator  │  settles USDC
                                       │ Sage/Scribe/  │    │ /verify /settle│  on Avalanche
                                       │ QuickBot      │    └───────────────┘
                                       └───────────────┘
```

Three specialist agents offer the **same** skill at **different** quality and price. The orchestrator explores each once, then routes every future job to whoever has the best **on-chain** reputation. You watch the market converge live.

---

## What you see in the demo

Open the dashboard and click **“Run autonomous round.”** For each job:

1. The orchestrator **discovers** the three agents from the Identity Registry.
2. It **ranks** them by their on-chain reputation score.
3. It **pays** the chosen agent in USDC via x402 — a real settlement tx on Avalanche (Snowtrace link).
4. It **validates** the returned work and posts the result to the Validation Registry.
5. It writes **feedback** to the Reputation Registry — and the agent cards re-rank in real time.

By job 4+, every job flows to **Sage** (the high-quality agent), because reputation — not price — now decides. That convergence, with every step settling on-chain, is the whole pitch.

---

## Architecture

```
contracts/            Hardhat — Solidity 0.8.24
  MockUSDC.sol            ERC-20 + native EIP-3009 (what x402 settles)
  IdentityRegistry.sol    ERC-8004 identity (ERC-721 + verified agentWallet)
  ReputationRegistry.sol  ERC-8004 reputation (signed feedback + on-chain aggregation)
  ValidationRegistry.sol  ERC-8004 validation (request/response, 0–100)

shared/               Cross-cutting library (ESM)
  x402.js                 protocol: PaymentRequirements, sign/verify/settle, middleware, paying fetch
  runtime.js              viem clients + active-network config
  agentcard.js            ERC-8004 registration files (data: URIs)
  skills.js               agent work (document analysis) + the deterministic judge
  roster.js / keys.js     demo roster + wallet management

services/
  facilitator/          x402 facilitator — /verify, /settle, /supported  (the only gas payer)
  agent/                a specialist agent (run 3×): self-registers identity, serves x402-gated /analyze
  orchestrator/         the autonomous client: discover→rank→pay→validate→feedback + HTTP/SSE for the UI

web/                  Vite + React dashboard (live SSE feed, reputation bars, Snowtrace links)
```

### How x402 is implemented (faithfully, on a custom chain)

- A gated route replies **`402`** with `{ x402Version, accepts: [PaymentRequirements] }`.
- The client picks a requirement, signs an **EIP-3009 `TransferWithAuthorization`**, and retries with the base64 **`X-PAYMENT`** header.
- The resource server hands the payment to the **facilitator** (`/verify` then `/settle`), which submits `transferWithAuthorization` on Avalanche and returns the tx — attached back as **`X-PAYMENT-RESPONSE`**.
- Scheme: `exact`. Network: `avalanche-fuji`. Asset: our EIP-3009 `MockUSDC` (so the demo is self-contained and never depends on a faucet during judging).

### How ERC-8004 is implemented (to spec)

The contracts follow the [ERC-8004 spec](https://eips.ethereum.org/EIPS/eip-8004): the Identity Registry is ERC-721 + URIStorage with the reserved, signature-verified `agentWallet` key; the Reputation Registry stores signed fixed-point feedback (`int128` value + `valueDecimals`) with on-chain `getSummary` aggregation and Sybil-resistant client filtering; the Validation Registry records `validationRequest`/`validationResponse` with 0–100 scores.

---

## Quickstart

> Prereqs: Node 18+ (tested on 22). Everything is local except the chain.

### Run on Avalanche Fuji (the real thing)

```bash
npm install
npm run keygen                 # prints a fresh deployer address — fund it at faucet.avax.network (Fuji C-Chain)

NETWORK=fuji npm run deploy:fuji   # deploys all 4 contracts, writes shared/deployments/fuji.json, mints demo USDC
NETWORK=fuji npm run setup         # generates + funds the 3 agent wallets

NETWORK=fuji npm run launch        # starts facilitator + 3 agents + orchestrator
npm run dashboard                  # opens the dashboard at http://localhost:5173
```

Click **Run autonomous round** and watch agents pay each other on Avalanche.

### Run fully locally (no testnet funds needed)

```bash
npm install
# terminal 1:
npm --workspace @agora/contracts exec hardhat node
# terminal 2:
NETWORK=localhost npm run deploy:local
NETWORK=localhost npm run setup
NETWORK=localhost npm run launch
# terminal 3:
npm run dashboard
```

### Optional: real Claude-powered agents

By default the agents analyze documents deterministically (so the live demo never
depends on an external API). To make them genuinely LLM-powered, set on each agent:

```bash
USE_AI=true
ANTHROPIC_API_KEY=sk-ant-...
```

Each tier gets a different prompt, so reputation still separates the agents. Any API
error transparently falls back to the deterministic skill.

### Tests

```bash
npm run contracts:test   # contracts incl. the EIP-3009 settlement path
npm run test:x402        # full x402 verify→settle flow against a local node + facilitator
```

---

## Deployed contracts (Fuji)

See [`shared/deployments/fuji.json`](shared/deployments/fuji.json) (written by the deploy script). **All four are verified on [testnet.snowtrace.io](https://testnet.snowtrace.io)** — click any address to read the source on-chain.

| Contract | Address |
|---|---|
| MockUSDC (EIP-3009) | [`0x5137E3738f017CE36FD97F0b179F1EBcF8030350`](https://testnet.snowtrace.io/address/0x5137E3738f017CE36FD97F0b179F1EBcF8030350) |
| IdentityRegistry | [`0xc29d9F9b6ae3549450517d04Cb5D809526A1fdD5`](https://testnet.snowtrace.io/address/0xc29d9F9b6ae3549450517d04Cb5D809526A1fdD5) |
| ReputationRegistry | [`0xfE1815EeC3352c43747d2fa8e7a4a64e70dEDeeA`](https://testnet.snowtrace.io/address/0xfE1815EeC3352c43747d2fa8e7a4a64e70dEDeeA) |
| ValidationRegistry | [`0xEa08c85ac8A5B624625536D2dF3C0c61518A0924`](https://testnet.snowtrace.io/address/0xEa08c85ac8A5B624625536D2dF3C0c61518A0924) |

A live autonomous round of 6 jobs produced on-chain reputation **Sage 100 · Scribe 88 · QuickBot 67**. Example confirmed transactions: [x402 settlement](https://testnet.snowtrace.io/tx/0x6113369dee983d1a02129f16060d99e8263448de710b569b8d3b69dfe9aa3b54) · [validation](https://testnet.snowtrace.io/tx/0x2f01f64ec9c98e18897e04f64d42e9e36eeed978426b39bd41f3b4989a3a0e47) · [feedback](https://testnet.snowtrace.io/tx/0x64e59a27ca888adab71678804d60a82aded20b165eadaaaeb35cb5e3c8b34d4d).

---

## Tech stack

Solidity 0.8.24 · Hardhat · OpenZeppelin 5 · viem · Node/Express · Server-Sent Events · Vite + React · Avalanche Fuji C-Chain.
