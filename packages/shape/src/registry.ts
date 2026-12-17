import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const SHAPE_RPC_URL = "https://mainnet.shape.network";

export interface ShapePublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.shape.network/";
const chainlistSource = "https://chainlist.org/chain/360";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, 10-item batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across both providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const SHAPE_MAINNET_REGISTRY: readonly ShapePublicRpcEndpoint[] = [
  {
    id: "shape-alchemy",
    provider: "Alchemy Public",
    url: "https://shape-mainnet.g.alchemy.com/public",
    sourceUrls: [chainlistSource, "https://docs.alchemy.com/"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
  {
    id: "shape-official",
    provider: "Shape",
    url: SHAPE_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SHAPE_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SHAPE_MAINNET_REGISTRY);
