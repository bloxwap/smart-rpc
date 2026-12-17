import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const SCROLL_RPC_URL = "https://rpc.scroll.io";

export interface ScrollPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.scroll.io/";
const chainlistSource = "https://chainlist.org/chain/534352";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, and distinct historical state at block 1 across
 * all five providers). Pocket Network publishes 2,000 requests/IP/minute (rps: 33).
 * Providers disagreed on safe/finalized tags during review, so blockTags stay on latest/pending.
 */
const blockTags = ["latest", "pending"] as const;

export const SCROLL_MAINNET_REGISTRY: readonly ScrollPublicRpcEndpoint[] = [
  {
    id: "scroll-drpc",
    provider: "dRPC",
    url: "https://scroll.drpc.org",
    webSocketUrl: "wss://scroll.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/scroll-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "scroll-sentio",
    provider: "Sentio",
    url: "https://scroll.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "scroll-publicnode",
    provider: "PublicNode",
    url: "https://scroll-rpc.publicnode.com",
    webSocketUrl: "wss://scroll-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://scroll.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "scroll-pocket",
    provider: "Pocket Network",
    url: "https://scroll.api.pocket.network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
    rps: 33,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "scroll-official",
    provider: "Scroll",
    url: SCROLL_RPC_URL,
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SCROLL_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SCROLL_MAINNET_REGISTRY);
