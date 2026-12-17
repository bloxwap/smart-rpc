import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MEGAETH_RPC_URL = "https://mainnet.megaeth.com/rpc";

export interface MegaethPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.megaeth.com/";
const chainlistSource = "https://chainlist.org/chain/4326";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, safe/finalized agreement, and distinct historical
 * nonces at block 1 and mid-history). Sentio's public node pruned early blocks and stays
 * archive: false; earliest stays disabled because providers disagreed on earliest height.
 */
const blockTags = ["latest", "pending", "safe", "finalized"] as const;

export const MEGAETH_MAINNET_REGISTRY: readonly MegaethPublicRpcEndpoint[] = [
  {
    id: "megaeth-drpc",
    provider: "dRPC",
    url: "https://megaeth.drpc.org",
    webSocketUrl: "wss://megaeth.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/megaeth-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "megaeth-official",
    provider: "MegaETH",
    url: MEGAETH_RPC_URL,
    webSocketUrl: "wss://mainnet.megaeth.com/ws",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "megaeth-sentio",
    provider: "Sentio",
    url: "https://megaeth.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "megaeth-tenderly",
    provider: "Tenderly",
    url: "https://megaeth.gateway.tenderly.co",
    webSocketUrl: "wss://megaeth.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "megaeth-globalstake",
    provider: "GlobalStake",
    url: "https://rpc-megaeth-mainnet.globalstake.io",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MEGAETH_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MEGAETH_MAINNET_REGISTRY);
