import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MYTHOS_RPC_URL = "https://mythos-mainnet.g.alchemy.com/public";

export interface MythosPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.alchemy.com/";
const chainlistSource = "https://chainlist.org/chain/42018";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS default verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, 10-item batching, 10-block log spans, safe/finalized/earliest tags, and block-1 archive state). Supply keyed Alchemy credentials via createProviders() for production traffic.
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const MYTHOS_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: MYTHOS_RPC_URL,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
];

const MYTHOS_MAINNET_METADATA = [
  {
    id: "mythos-alchemy",
    provider: "Alchemy Public",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly MythosPublicRpcEndpoint[] =>
  MYTHOS_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...MYTHOS_MAINNET_METADATA[index]!, ...endpoint }));

export const MYTHOS_MAINNET_REGISTRY: readonly MythosPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MYTHOS_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MYTHOS_MAINNET_RUNTIME_ENDPOINTS);
