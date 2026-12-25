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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const MEGAETH_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://megaeth.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: MEGAETH_RPC_URL,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://megaeth.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: "https://megaeth.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://rpc-megaeth-mainnet.globalstake.io",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const MEGAETH_MAINNET_METADATA = [
  {
    id: "megaeth-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://megaeth.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/megaeth-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "megaeth-official",
    provider: "MegaETH",
    webSocketUrl: "wss://mainnet.megaeth.com/ws",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
  {
    id: "megaeth-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "megaeth-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://megaeth.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "megaeth-globalstake",
    provider: "GlobalStake",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly MegaethPublicRpcEndpoint[] =>
  MEGAETH_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...MEGAETH_MAINNET_METADATA[index]!, ...endpoint }));

export const MEGAETH_MAINNET_REGISTRY: readonly MegaethPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MEGAETH_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MEGAETH_MAINNET_RUNTIME_ENDPOINTS);
