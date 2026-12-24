import type { BudgetConfig, EndpointTier, EndpointTransport, PublicRpcEndpoint, RequestScope } from "@smart-rpc/core";

/** Genesis hashes from smart-solana at ff5891a. */
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const TESTNET_GENESIS_HASH = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

/** Alias used by `createSmartRpc` examples. The genesis-hash CAIP-2 id is registered too. */
export const SOLANA_MAINNET_CAIP = "solana:mainnet";
export const SOLANA_DEVNET_CAIP = "solana:devnet";
export const SOLANA_TESTNET_CAIP = "solana:testnet";

export const SOLANA_MAINNET_GENESIS_CAIP = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const SOLANA_DEVNET_GENESIS_CAIP = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const SOLANA_TESTNET_GENESIS_CAIP = "solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

export type SolanaCluster = "mainnet" | "devnet" | "testnet";

export interface SolanaEndpointConfig {
  url: string;
  /** Redacted display URL for events, snapshots, and errors. Default: `url`. */
  publicUrl?: string | undefined;
  label?: string | undefined;
  weight?: number | undefined;
  /** Keep this endpoint's weight fixed or fade it as a prior. Overrides pool `weighting`. */
  weighting?: "fixed" | "prior" | undefined;
  /** Endpoint tier for dynamic priority weighting (`"free"` or `"keyed"`). Default: `"free"`. */
  tier?: EndpointTier | undefined;
  /** Wire transport kind for dynamic priority weighting (`"http"` or `"websocket"`). Default: inferred from `url`. */
  transport?: EndpointTransport | undefined;
  rps?: number | undefined;
  burst?: number | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
  providerGroup?: string | undefined;
  providerBudget?: BudgetConfig | undefined;
  /** Share `providerBudget` across chains inside a `PoolShareScope`. */
  crossChainBudget?: boolean | undefined;
  unsupportedMethods?: readonly string[] | undefined;
  scope?: RequestScope | undefined;
}

/** Methods PublicNode's keyless Solana gateways refuse without a personal token. */
const PUBLICNODE_TOKEN_GATED_METHODS: readonly string[] = [
  "getProgramAccounts",
  "getTokenAccountsByOwner",
  "getTokenAccountsByDelegate",
  "getTokenAccountBalance",
  "getTokenSupply",
  "getTokenLargestAccounts",
  "getSupply",
  "getLargestAccounts",
];

/** Endpoint config arrays retain the original public API and provider labels. */
export const MAINNET_ENDPOINTS: readonly SolanaEndpointConfig[] = [
  {
    label: "solana",
    url: "https://api.mainnet.solana.com",
    // The public cluster limits each method to 40 requests per 10 seconds and each IP to 100.
    // A burst of 6 followed by 3 r/s sends at most 36 of one method in any 10 seconds.
    rps: 3,
    burst: 6,
  },
  {
    label: "sentio",
    url: "https://solana.rpc.sentio.xyz",
    // Live-verified 2026-12-08: ~48-52ms reads, 6/6 burst OK (108ms burst p50), and
    // supports getTokenSupply and getTokenAccountsByOwner in addition to standard reads.
    rps: 4,
    burst: 8,
  },
  {
    label: "publicnode",
    url: "https://solana-rpc.publicnode.com",
    // No numeric limit is published. 300 of 300 getBalance reads at 5 r/s over 60 seconds
    // succeeded (2026-11-27); the budget stays below that measured rate.
    rps: 4,
    burst: 8,
    // Live probes (2026-11-08) on mainnet and testnet: these return HTTP 403/-32602
    // "Indexed requests require a personal token" (getLargestAccounts: 410 disabled).
    // -32602 is terminal for callers, so the pool must never route them here.
    unsupportedMethods: PUBLICNODE_TOKEN_GATED_METHODS,
  },
  // Solana Vibe Station's public endpoint is still published by its operator, but every request
  // from the audit client timed out on TCP connect for over 15 minutes on 2026-11-27 (303 of 303),
  // so it is no longer a default. Configure it explicitly where it is reachable.
  {
    label: "pocket",
    url: "https://solana.api.pocket.network",
    rps: 3,
    burst: 3,
    // Pocket documents getTokenAccountsByOwner as unreliable on its public Solana gateway.
    // getProgramAccounts for the SPL Token program returns terminal -32602 "not served by
    // this endpoint (multi-minute account-index scans)" (live probe 2026-11-08).
    unsupportedMethods: ["getTokenAccountsByOwner", "getProgramAccounts"],
  },
];

export const DEVNET_ENDPOINTS: readonly SolanaEndpointConfig[] = [
  {
    label: "solana-devnet",
    url: "https://api.devnet.solana.com",
    rps: 3,
    burst: 3,
  },
];

export const TESTNET_ENDPOINTS: readonly SolanaEndpointConfig[] = [
  {
    label: "solana-testnet",
    url: "https://api.testnet.solana.com",
    rps: 3,
    burst: 3,
  },
  {
    label: "publicnode-testnet",
    url: "https://solana-testnet-rpc.publicnode.com",
    rps: 3,
    burst: 3,
    // Live probes (2026-11-08) on mainnet and testnet: these return HTTP 403/-32602
    // "Indexed requests require a personal token" (getLargestAccounts: 410 disabled).
    // -32602 is terminal for callers, so the pool must never route them here.
    unsupportedMethods: PUBLICNODE_TOKEN_GATED_METHODS,
  },
];

interface SolanaRegistryMeta {
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const buildSolanaRegistry = (
  endpoints: readonly SolanaEndpointConfig[],
  metadata: readonly SolanaRegistryMeta[],
): readonly PublicRpcEndpoint[] =>
  endpoints.map((endpoint, index) => ({
    id: endpoint.label!,
    url: endpoint.url,
    ...metadata[index]!,
    rps: endpoint.rps!,
    burst: endpoint.burst!,
    ...(endpoint.unsupportedMethods === undefined ? {} : { unsupportedMethods: endpoint.unsupportedMethods }),
  }));

/**
 * Public HTTP RPCs that do not require an account or API key. Source review does
 * not guarantee availability. Budgets are conservative local routing limits;
 * chain checks, probes, retries, and ordinary calls all spend the same tokens.
 */
export const MAINNET_REGISTRY: readonly PublicRpcEndpoint[] = /* @__PURE__ */ buildSolanaRegistry(
  MAINNET_ENDPOINTS,
  [
    {
      provider: "Solana",
      sourceUrls: ["https://solana.com/docs/references/clusters"],
      reviewedAt: "2026-12-08",
    },
    {
      provider: "Sentio",
      sourceUrls: ["https://docs.sentio.xyz/docs/supported-network"],
      reviewedAt: "2026-12-08",
    },
    {
      provider: "PublicNode",
      sourceUrls: ["https://solana.publicnode.com/"],
      reviewedAt: "2026-12-08",
    },
    {
      provider: "Pocket Network",
      sourceUrls: [
        "https://docs.pocket.network/developers/supported-chains/",
        "https://docs.pocket.network/developers/integration-examples/",
      ],
      reviewedAt: "2026-12-08",
    },
  ],
);

/** Source-backed development network RPCs, isolated from mainnet. */
export const DEVNET_REGISTRY: readonly PublicRpcEndpoint[] = /* @__PURE__ */ buildSolanaRegistry(
  DEVNET_ENDPOINTS,
  [
    {
      provider: "Solana",
      sourceUrls: ["https://solana.com/docs/references/clusters"],
      reviewedAt: "2026-11-08",
    },
  ],
);

/** Source-backed test network RPCs, isolated from mainnet and devnet. */
export const TESTNET_REGISTRY: readonly PublicRpcEndpoint[] = /* @__PURE__ */ buildSolanaRegistry(
  TESTNET_ENDPOINTS,
  [
    {
      provider: "Solana",
      sourceUrls: ["https://solana.com/docs/references/clusters"],
      reviewedAt: "2026-11-08",
    },
    {
      provider: "PublicNode",
      sourceUrls: [
        "https://solana.publicnode.com/",
        "https://www.comparenodes.com/library/public-endpoints/solana/",
      ],
      reviewedAt: "2026-11-08",
    },
  ],
);

export function defaultEndpoints(cluster: SolanaCluster): readonly SolanaEndpointConfig[] {
  if (cluster === "mainnet") return MAINNET_ENDPOINTS;
  if (cluster === "devnet") return DEVNET_ENDPOINTS;
  return TESTNET_ENDPOINTS;
}

export function defaultGenesisHash(cluster: SolanaCluster): string {
  if (cluster === "mainnet") return MAINNET_GENESIS_HASH;
  if (cluster === "devnet") return DEVNET_GENESIS_HASH;
  return TESTNET_GENESIS_HASH;
}

export function defaultChainIds(cluster: SolanaCluster): readonly string[] {
  if (cluster === "mainnet") return [SOLANA_MAINNET_CAIP, SOLANA_MAINNET_GENESIS_CAIP];
  if (cluster === "devnet") return [SOLANA_DEVNET_CAIP, SOLANA_DEVNET_GENESIS_CAIP];
  return [SOLANA_TESTNET_CAIP, SOLANA_TESTNET_GENESIS_CAIP];
}
