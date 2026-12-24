import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

/** Official public Base mainnet JSON-RPC endpoint. */
export const BASE_RPC_URL = "https://mainnet.base.org";

/** Submission only. This URL must not be used as a general-purpose pool endpoint. */
export const BASE_SEQUENCER_URL = "https://mainnet-sequencer.base.org";

/** Documentation-backed endpoint configuration; absent limits are unverified. */
export interface BasePublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const DRPC_FILTER_METHODS = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
] as const;

/**
 * Numeric `rps`/`burst` appear only where the operator publishes a keyless allowance
 * (Pocket); elsewhere supply your own traffic policy. Neither a quota nor an SLA is inferred.
 *
 * Capabilities were re-verified live on 2026-11-08. `archive: true` means historical state
 * back to genesis answered; `batch` was enabled where a 10-item JSON batch succeeded.
 * `maxBatchSize: 10` is the largest size verified across these providers (a 20-item batch
 * drew 429s from Tenderly on other chains), not a published provider maximum, except dRPC's
 * documented 3-item limit. Debug, trace, subscriptions and pinning remain disabled.
 */
/** @internal Runtime-only Base mainnet defaults without documentation provenance metadata. */
export const BASE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://base.rpc.sentio.xyz",
    // Live-verified 2026-12-08: ~46-50ms reads, 8/8 concurrent burst stability, distinct
    // historical archive state at block 1, 5-item batches, and 1,000-block log range.
    capabilities: {
      batch: true,
      maxBatchSize: 5,
      maxLogBlockRange: 1_000,
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://base.drpc.org",
    unsupportedMethods: DRPC_FILTER_METHODS,
    // Documented 3-item batch limit; keyless eth_getLogs spans over ~101 blocks fail (code 35).
    capabilities: {
      batch: true,
      maxBatchSize: 3,
      maxLogBlockRange: 100,
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://base.gateway.tenderly.co",
    capabilities: {
      batch: true,
      maxBatchSize: 10,
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: BASE_RPC_URL,
    // Every eth_getLogs (including single-block queries) returned 429 -32011 "request limit
    // reached" across repeated runs, while other reads succeeded at 5 rps.
    unsupportedMethods: ["eth_getLogs"],
    capabilities: {
      batch: true,
      maxBatchSize: 10,
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://base-rpc.publicnode.com",
    // Deep historical state returns 403 "Archive requests require a personal token".
    capabilities: {
      batch: true,
      maxBatchSize: 10,
      archive: false,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
];

const BASE_MAINNET_METADATA = [
  {
    id: "base-sentio",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/8453",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "base-drpc",
    provider: "dRPC",
    sourceUrls: [
      "https://drpc.org/chainlist/base-mainnet-rpc",
      "https://drpc.org/docs/howitworks/ratelimiting",
      "https://chainlist.org/chain/8453",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "base-tenderly",
    provider: "Tenderly",
    sourceUrls: [
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
      "https://chainlist.org/chain/8453",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "base-mainnet",
    provider: "Base",
    sourceUrls: ["https://docs.base.org/get-started/connect-to-base", "https://chainlist.org/chain/8453"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "base-publicnode",
    provider: "PublicNode",
    sourceUrls: ["https://base.publicnode.com/", "https://chainlist.org/chain/8453"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly BasePublicRpcEndpoint[] =>
  BASE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...BASE_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

export const BASE_MAINNET_REGISTRY: readonly BasePublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const BASE_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(BASE_MAINNET_RUNTIME_ENDPOINTS);
