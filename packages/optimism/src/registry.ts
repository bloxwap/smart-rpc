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

/**
 * Unknown provider quotas are not inferred.
 * Capabilities were re-verified live on 2026-12-08: `batch` where JSON batches succeeded
 * (5 on Sentio, 10 elsewhere), and `archive` where historical state answered. Tenderly's
 * archive starts at Bedrock.
 */
export const OPTIMISM_MAINNET_REGISTRY: readonly OptimismPublicRpcEndpoint[] = [
  {
    id: "optimism-sentio",
    url: "https://optimism.rpc.sentio.xyz",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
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
    id: "optimism-tenderly",
    url: "https://optimism.gateway.tenderly.co",
    provider: "Tenderly",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
    ],
    reviewedAt: "2026-12-08",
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
    id: "optimism-nodies",
    url: "https://optimism-public.nodies.app",
    provider: "Nodies",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://docs.nodies.app/",
    ],
    reviewedAt: "2026-12-08",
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
    id: "optimism-publicnode",
    url: "https://optimism-rpc.publicnode.com",
    provider: "PublicNode",
    sourceUrls: [
      "https://chainlist.org/chain/10",
      "https://www.publicnode.com/",
    ],
    reviewedAt: "2026-12-08",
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
    id: "optimism-mainnet",
    url: OPTIMISM_RPC_URL,
    provider: "Optimism",
    sourceUrls: ["https://docs.optimism.io/op-mainnet/network-information/connecting-to-op"],
    reviewedAt: "2026-12-08",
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

export const OPTIMISM_MAINNET_ENDPOINTS: readonly string[] = OPTIMISM_MAINNET_REGISTRY.map(({ url }) => url);
