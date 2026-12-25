import type { EthereumEndpointCapabilities, EthereumEndpointConfig } from "@smart-rpc/ethereum";

/** Documentation-backed Arbitrum One endpoint configuration. */
export interface ArbitrumRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  readonly ipv6: boolean;
  readonly capabilities: EthereumEndpointCapabilities;
}

/** Arbitrum One execution RPC, separate from the sequencer and its feed. */
export const ARBITRUM_RPC_URL = "https://arb1.arbitrum.io/rpc";
/** Write-only endpoint; it cannot verify chain identity or serve pool health probes. */
export const ARBITRUM_SEQUENCER_URL = "https://arb1-sequencer.arbitrum.io/rpc";
/** Nitro feed protocol, not a JSON-RPC WebSocket endpoint. */
export const ARBITRUM_SEQUENCER_FEED_URL = "wss://arb1-feed.arbitrum.io/feed";

const DRPC_FILTER_METHODS = /* @__PURE__ */ Object.freeze([
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
] as const);

/** @internal Runtime-only Arbitrum One defaults without documentation provenance metadata. */
export const ARBITRUM_MAINNET_RUNTIME_ENDPOINTS = [
  {
    url: "https://arbitrum-one.rpc.sentio.xyz",
    // Live-verified 2026-12-08: ~47-51ms reads with 8/8 concurrent burst stability, 5-item batches,
    // 1,000-block log span, and post-Nitro historical state (block 22,207,817+).
    capabilities: {
      subscriptions: false,
      batch: true,
      maxBatchSize: 5,
      maxLogBlockRange: 1_000,
      archive: true,
      debug: false,
      trace: false,
      pinning: false,
      blockTags: ["latest", "pending"] as const,
    },
  },
  {
    url: "https://arbitrum.drpc.org",
    unsupportedMethods: DRPC_FILTER_METHODS,
    // Numeric-block state returned "Unknown state" even 1,000 blocks back, so archive stays off.
    capabilities: {
      subscriptions: false,
      batch: true,
      maxBatchSize: 3,
      maxLogBlockRange: 100,
      archive: false,
      debug: false,
      trace: false,
      pinning: false,
      blockTags: ["latest", "pending"] as const,
    },
  },
  {
    url: "https://arbitrum.gateway.tenderly.co",
    capabilities: {
      subscriptions: false,
      batch: true,
      maxBatchSize: 10,
      archive: true,
      debug: false,
      trace: false,
      pinning: false,
      blockTags: ["latest", "pending"] as const,
    },
  },
  {
    url: ARBITRUM_RPC_URL,
    // Full node: historical state returns "missing trie node".
    capabilities: {
      subscriptions: false,
      batch: true,
      maxBatchSize: 10,
      archive: false,
      debug: false,
      trace: false,
      pinning: false,
      blockTags: ["latest", "pending"] as const,
    },
  },
  {
    url: "https://arbitrum-one-rpc.publicnode.com",
    // State or logs older than roughly 60-100 blocks return 403 "Archive requests require a personal token".
    capabilities: {
      subscriptions: false,
      batch: true,
      maxBatchSize: 10,
      archive: false,
      debug: false,
      trace: false,
      pinning: false,
      blockTags: ["latest", "pending"] as const,
    },
  },
] as const;

function buildArbitrumRegistry() {
  const [sentio, drpc, tenderly, official, publicnode] = ARBITRUM_MAINNET_RUNTIME_ENDPOINTS;
  return Object.freeze([
    Object.freeze({
      id: "arbitrum-sentio" as const,
      url: sentio.url,
      provider: "Sentio" as const,
      sourceUrls: [
        "https://chainlist.org/chain/42161",
        "https://docs.sentio.xyz/docs/supported-network",
      ] as const,
      reviewedAt: "2026-12-08" as const,
      ipv6: false as const,
      capabilities: Object.freeze(sentio.capabilities),
    }),
    Object.freeze({
      id: "arbitrum-drpc" as const,
      url: drpc.url,
      provider: "dRPC" as const,
      sourceUrls: [
        "https://chainlist.org/chain/42161",
        "https://drpc.org/chainlist/arbitrum-mainnet-rpc",
        "https://drpc.org/docs/howitworks/ratelimiting",
      ] as const,
      reviewedAt: "2026-12-08" as const,
      ipv6: false as const,
      unsupportedMethods: drpc.unsupportedMethods,
      capabilities: Object.freeze(drpc.capabilities),
    }),
    Object.freeze({
      id: "arbitrum-tenderly" as const,
      url: tenderly.url,
      provider: "Tenderly" as const,
      sourceUrls: [
        "https://chainlist.org/chain/42161",
        "https://docs.tenderly.co/node-rpc/rpc-reference",
        "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
      ] as const,
      reviewedAt: "2026-12-08" as const,
      ipv6: false as const,
      capabilities: Object.freeze(tenderly.capabilities),
    }),
    Object.freeze({
      id: "arbitrum-public" as const,
      url: official.url,
      provider: "Offchain Labs" as const,
      sourceUrls: ["https://docs.arbitrum.io/chain-info"] as const,
      reviewedAt: "2026-12-08" as const,
      ipv6: false as const,
      capabilities: Object.freeze(official.capabilities),
    }),
    Object.freeze({
      id: "arbitrum-publicnode" as const,
      url: publicnode.url,
      provider: "PublicNode" as const,
      sourceUrls: [
        "https://chainlist.org/chain/42161",
        "https://www.publicnode.com/",
      ] as const,
      reviewedAt: "2026-12-08" as const,
      ipv6: false as const,
      capabilities: Object.freeze(publicnode.capabilities),
    }),
  ]);
}

/**
 * Numeric rate limits appear only where an operator publishes a keyless allowance (Pocket).
 * Capabilities were re-verified live on 2026-11-08: `batch` where a 10-item JSON batch
 * succeeded (10 is the largest size verified across providers, not a published maximum,
 * except dRPC's documented 3-item limit), and `archive` where post-Nitro historical state
 * answered. Pre-Nitro (classic) state is unavailable from every public endpoint here.
 * safe/finalized stay disabled: providers disagreed on the `safe` head during review.
 */
export const ARBITRUM_MAINNET_REGISTRY: readonly ArbitrumRpcEndpoint[] = /* @__PURE__ */ buildArbitrumRegistry();

const frozenUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  Object.freeze(entries.map(({ url }) => url));

export const ARBITRUM_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ frozenUrls(ARBITRUM_MAINNET_RUNTIME_ENDPOINTS);
