import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const OPTIMISM_RPC_URL = "https://mainnet.optimism.io";
/** Write-only endpoint, deliberately excluded from the general RPC pool. */
export const OPTIMISM_SEQUENCER_URL = "https://mainnet-sequencer.optimism.io";
/** Preconfirmation stream, not an Ethereum JSON-RPC WebSocket endpoint. */
export const OPTIMISM_SUBBLOCKS_URL = "wss://op-mainnet-fb-ws-pub.optimism.io/ws";

export interface OptimismPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

/** @internal Runtime-only OP Mainnet defaults without documentation provenance metadata. */
export const OPTIMISM_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://optimism.rpc.sentio.xyz",
    // Live-verified 2026-12-08: distinct historical archive state at block 1, 5-item batches,
    // 1,000-block log span, and 8/8 concurrent burst stability (~49-54ms).
    capabilities: {
      archive: true,
      batch: true,
      maxBatchSize: 5,
      maxLogBlockRange: 1_000,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://optimism.gateway.tenderly.co",
    capabilities: {
      archive: true,
      batch: true,
      maxBatchSize: 10,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://optimism-public.nodies.app",
    // Live-verified 2026-12-08: ~93ms across reads with 8/8 concurrent burst stability and
    // 10-item batches; replaces slower Pocket (188ms) default.
    capabilities: {
      archive: false,
      batch: true,
      maxBatchSize: 10,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: "https://optimism-rpc.publicnode.com",
    // Historical state returns 403 "Archive requests require a personal token".
    capabilities: {
      archive: false,
      batch: true,
      maxBatchSize: 10,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
  {
    url: OPTIMISM_RPC_URL,
    // An 11+ item batch returns 413 -32014 "To send batches over 10 items, consider using a dedicated API provider".
    capabilities: {
      archive: true,
      batch: true,
      maxBatchSize: 10,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
    },
  },
];

const OPTIMISM_MAINNET_METADATA = [
  {
    id: "optimism-sentio",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "optimism-tenderly",
    provider: "Tenderly",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "optimism-nodies",
    provider: "Nodies",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.nodies.app/",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "optimism-publicnode",
    provider: "PublicNode",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://www.publicnode.com/",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "optimism-mainnet",
    provider: "Optimism",
    sourceUrls: ["https://docs.optimism.io/op-mainnet/network-information/connecting-to-op"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly OptimismPublicRpcEndpoint[] =>
  OPTIMISM_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...OPTIMISM_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Unknown provider quotas are not inferred.
 * Capabilities were re-verified live on 2026-12-08: `batch` where JSON batches succeeded
 * (5 on Sentio, 10 elsewhere), and `archive` where historical state answered. Tenderly's
 * archive starts at Bedrock.
 */
export const OPTIMISM_MAINNET_REGISTRY: readonly OptimismPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const OPTIMISM_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(OPTIMISM_MAINNET_RUNTIME_ENDPOINTS);
