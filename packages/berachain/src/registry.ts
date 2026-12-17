import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const BERACHAIN_RPC_URL = "https://rpc.berachain.com";

export interface BerachainPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented WebSocket URL only; never synthesized from HTTP or added to HTTP pools. */
  readonly webSocketUrl?: string;
}

const filterMethods = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
] as const;

const officialSource = "https://docs.berachain.com/";
const chainlistSource = "https://chainlist.org/chain/80094";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, CometBFT safe/finalized agreement, and distinct
 * historical contract state at block 1 vs latest). PublicNode prunes historical state.
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

export const BERACHAIN_MAINNET_REGISTRY: readonly BerachainPublicRpcEndpoint[] = [
  {
    id: "berachain-sentio",
    provider: "Sentio",
    url: "https://berachain.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "berachain-drpc",
    provider: "dRPC",
    url: "https://berachain.drpc.org",
    webSocketUrl: "wss://berachain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/berachain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "berachain-official",
    provider: "Berachain",
    url: BERACHAIN_RPC_URL,
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "berachain-publicnode",
    provider: "PublicNode",
    url: "https://berachain-rpc.publicnode.com",
    webSocketUrl: "wss://berachain-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://berachain.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "berachain-tenderly",
    provider: "Tenderly",
    url: "https://berachain.gateway.tenderly.co",
    webSocketUrl: "wss://berachain.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BERACHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BERACHAIN_MAINNET_REGISTRY);
