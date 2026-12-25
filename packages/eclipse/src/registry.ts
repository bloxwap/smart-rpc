import type { PublicRpcEndpoint } from "@smart-rpc/core";
import type { SolanaEndpointConfig } from "@smart-rpc/solana";

/** Canonical Eclipse Mainnet SVM genesis hash (verified live 2026-12-17). */
export const ECLIPSE_MAINNET_GENESIS_HASH = "EAQLJCV2mh23BsK2P9oYpV5CHVLDNHTxYss3URrNmg3s";
/** Canonical Eclipse Testnet SVM genesis hash (verified live 2026-12-17). */
export const ECLIPSE_TESTNET_GENESIS_HASH = "CX4huckiV9QNAkKNVKi5Tj8nxzBive5kQimd94viMKsU";

export const ECLIPSE_MAINNET_CAIP = "solana:eclipse";
export const ECLIPSE_MAINNET_GENESIS_CAIP = `solana:${ECLIPSE_MAINNET_GENESIS_HASH}`;
export const ECLIPSE_TESTNET_CAIP = "solana:eclipse-testnet";
export const ECLIPSE_TESTNET_GENESIS_CAIP = `solana:${ECLIPSE_TESTNET_GENESIS_HASH}`;

export const ECLIPSE_RPC_URL = "https://mainnetbeta-rpc.eclipse.xyz";
export const ECLIPSE_TESTNET_RPC_URL = "https://testnet.dev2.eclipsenetwork.xyz";

export const ECLIPSE_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 9 } as const;

export type EclipseNetwork = "mainnet" | "testnet";

const officialDocs = "https://docs.eclipse.xyz/";
const reviewedAt = "2026-12-17";

export const ECLIPSE_MAINNET_ENDPOINTS: readonly SolanaEndpointConfig[] = [
  {
    label: "eclipse-official",
    url: ECLIPSE_RPC_URL,
    rps: 3,
    burst: 6,
  },
];

export const ECLIPSE_TESTNET_ENDPOINTS: readonly SolanaEndpointConfig[] = [
  {
    label: "eclipse-testnet-official",
    url: ECLIPSE_TESTNET_RPC_URL,
    rps: 3,
    burst: 6,
  },
];

const buildEclipseRegistry = (entries: readonly SolanaEndpointConfig[]): readonly PublicRpcEndpoint[] =>
  entries.map(({ label, url, rps, burst }) => ({
    id: label!,
    url,
    provider: "Eclipse",
    sourceUrls: [officialDocs],
    reviewedAt,
    rps: rps!,
    burst: burst!,
  }));

/**
 * Keyless HTTPS default verified live on 2026-12-17 (6/6 concurrent burst, getGenesisHash,
 * getSlot, getBalance, and ~353ms slot cadence). Eclipse documents ~3 rps on the public RPC;
 * pass dedicated endpoints (e.g., Triton, Helius, BlockPI) for production workloads.
 */
export const ECLIPSE_MAINNET_REGISTRY: readonly PublicRpcEndpoint[] =
  /* @__PURE__ */ buildEclipseRegistry(ECLIPSE_MAINNET_ENDPOINTS);

/** Keyless Eclipse testnet default verified live on 2026-12-17 (6/6 burst, ~351ms slot cadence). */
export const ECLIPSE_TESTNET_REGISTRY: readonly PublicRpcEndpoint[] =
  /* @__PURE__ */ buildEclipseRegistry(ECLIPSE_TESTNET_ENDPOINTS);

export function defaultEclipseGenesisHash(network: EclipseNetwork): string {
  return network === "testnet" ? ECLIPSE_TESTNET_GENESIS_HASH : ECLIPSE_MAINNET_GENESIS_HASH;
}

export function defaultEclipseChainIds(network: EclipseNetwork): readonly string[] {
  return network === "testnet"
    ? [ECLIPSE_TESTNET_CAIP, ECLIPSE_TESTNET_GENESIS_CAIP]
    : [ECLIPSE_MAINNET_CAIP, ECLIPSE_MAINNET_GENESIS_CAIP];
}

export function defaultEclipseEndpoints(network: EclipseNetwork): readonly SolanaEndpointConfig[] {
  return network === "testnet" ? ECLIPSE_TESTNET_ENDPOINTS : ECLIPSE_MAINNET_ENDPOINTS;
}
