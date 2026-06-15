import { defineChain } from "viem";

/** Avalanche Fuji C-Chain (testnet). */
export const fuji = defineChain({
  id: 43113,
  name: "Avalanche Fuji",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.FUJI_RPC_URL || "https://api.avax-test.network/ext/bc/C/rpc"] },
  },
  blockExplorers: {
    default: { name: "Snowtrace", url: "https://testnet.snowtrace.io" },
  },
  testnet: true,
});

/** Avalanche C-Chain (mainnet) — used only for the optional bonus deploy. */
export const avalanche = defineChain({
  id: 43114,
  name: "Avalanche",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.AVALANCHE_RPC_URL || "https://api.avax.network/ext/bc/C/rpc"] },
  },
  blockExplorers: {
    default: { name: "Snowtrace", url: "https://snowtrace.io" },
  },
});

export const EXPLORER_TX = (chainId, hash) =>
  `${chainId === 43114 ? "https://snowtrace.io" : "https://testnet.snowtrace.io"}/tx/${hash}`;

export const EXPLORER_ADDRESS = (chainId, address) =>
  `${chainId === 43114 ? "https://snowtrace.io" : "https://testnet.snowtrace.io"}/address/${address}`;
