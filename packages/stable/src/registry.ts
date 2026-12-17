import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const STABLE_RPC_URL = "https://rpc.stable.xyz";

export interface StablePublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.stable.xyz/";
const chainlistSource = "https://chainlist.org/chain/988";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans). Sentio and Tenderly serve archive reads; dRPC and Stable official prune historical state and reject earliest.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

export const STABLE_MAINNET_REGISTRY: readonly StablePublicRpcEndpoint[] = [
  {
    id: "stable-sentio",
    provider: "Sentio",
    url: "https://stable-mainnet.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    id: "stable-drpc",
    provider: "dRPC",
    url: "https://stable-mainnet.drpc.org",
    webSocketUrl: "wss://stable-mainnet.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/stable-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 1 },
  },
  {
    id: "stable-tenderly",
    provider: "Tenderly",
    url: "https://stable.gateway.tenderly.co",
    webSocketUrl: "wss://stable.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
  {
    id: "stable-official",
    provider: "Stable",
    url: STABLE_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const STABLE_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(STABLE_MAINNET_REGISTRY);
