import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const GENSYN_RPC_URL = "https://rpc-gensyn-mainnet.t.conduit.xyz";

export interface GensynPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.gensyn.ai/";
const chainlistSource = "https://chainlist.org/chain/685689";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, 10-item batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across both providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const GENSYN_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: GENSYN_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://gensyn-mainnet.g.alchemy.com/public",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
];

const GENSYN_MAINNET_METADATA = [
  {
    id: "gensyn-conduit",
    provider: "Conduit",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "gensyn-alchemy",
    provider: "Alchemy Public",
    sourceUrls: [chainlistSource, "https://docs.alchemy.com/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly GensynPublicRpcEndpoint[] =>
  GENSYN_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...GENSYN_MAINNET_METADATA[index]!, ...endpoint }));

export const GENSYN_MAINNET_REGISTRY: readonly GensynPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const GENSYN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(GENSYN_MAINNET_RUNTIME_ENDPOINTS);
