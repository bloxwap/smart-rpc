import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MORPH_RPC_URL = "https://rpc.morph.network";

export interface MorphPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.morphl2.io/";
const chainlistSource = "https://chainlist.org/chain/2818";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across all four providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const MORPH_MAINNET_REGISTRY: readonly MorphPublicRpcEndpoint[] = [
  {
    id: "morph-drpc",
    provider: "dRPC",
    url: "https://morph.drpc.org",
    webSocketUrl: "wss://morph.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/morph-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "morph-official",
    provider: "Morph",
    url: MORPH_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "morph-bgw",
    provider: "Morph BGW",
    url: "https://rpc-bgw.morph.network",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "morph-quicknode",
    provider: "Morph QuickNode",
    url: "https://rpc-quicknode.morph.network",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MORPH_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MORPH_MAINNET_REGISTRY);
