import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ZKSYNC_RPC_URL = "https://mainnet.era.zksync.io";

export interface ZksyncPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.zksync.io/";
const chainlistSource = "https://chainlist.org/chain/324";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, safe/finalized agreement, and distinct historical
 * state at block 1). dRPC and Pocket Network pruned old history and rejected earliest.
 * Pocket Network publishes 2,000 requests/IP/minute (rps: 33).
 */
const blockTags = ["latest", "pending", "safe", "finalized"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const ZKSYNC_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://zksync.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://zksync-era.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: ZKSYNC_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://zksync.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5 },
  },
  {
    url: "https://zksync-era.api.pocket.network",
    rps: 33,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const ZKSYNC_MAINNET_METADATA = [
  {
    id: "zksync-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://zksync.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/zksync-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "zksync-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "zksync-official",
    provider: "zkSync",
    webSocketUrl: "wss://mainnet.era.zksync.io/ws",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
  {
    id: "zksync-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://zksync.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "zksync-pocket",
    provider: "Pocket Network",
    webSocketUrl: "wss://zksync-era.api.pocket.network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ZksyncPublicRpcEndpoint[] =>
  ZKSYNC_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...ZKSYNC_MAINNET_METADATA[index]!, ...endpoint }));

export const ZKSYNC_MAINNET_REGISTRY: readonly ZksyncPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const ZKSYNC_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(ZKSYNC_MAINNET_RUNTIME_ENDPOINTS);
