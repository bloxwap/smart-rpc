import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MODE_RPC_URL = "https://mainnet.mode.network";

export interface ModePublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.mode.network/";
const chainlistSource = "https://chainlist.org/chain/34443";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across both providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const MODE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://mode-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: MODE_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const MODE_MAINNET_METADATA = [
  {
    id: "mode-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "mode-official",
    provider: "Mode",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ModePublicRpcEndpoint[] =>
  MODE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...MODE_MAINNET_METADATA[index]!, ...endpoint }));

export const MODE_MAINNET_REGISTRY: readonly ModePublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MODE_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MODE_MAINNET_RUNTIME_ENDPOINTS);
