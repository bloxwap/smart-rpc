import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ZIRCUIT_RPC_URL = "https://mainnet.zircuit.com";

export interface ZircuitPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.zircuit.com/";
const chainlistSource = "https://chainlist.org/chain/48900";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement). Sentio serves archive reads while Zircuit's public endpoint prunes historical state.
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const ZIRCUIT_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: ZIRCUIT_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://zircuit.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
];

const ZIRCUIT_MAINNET_METADATA = [
  {
    id: "zircuit-official",
    provider: "Zircuit",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "zircuit-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ZircuitPublicRpcEndpoint[] =>
  ZIRCUIT_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...ZIRCUIT_MAINNET_METADATA[index]!, ...endpoint }));

export const ZIRCUIT_MAINNET_REGISTRY: readonly ZircuitPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const ZIRCUIT_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(ZIRCUIT_MAINNET_RUNTIME_ENDPOINTS);
