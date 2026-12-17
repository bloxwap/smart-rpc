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

export const ZIRCUIT_MAINNET_REGISTRY: readonly ZircuitPublicRpcEndpoint[] = [
  {
    id: "zircuit-official",
    provider: "Zircuit",
    url: ZIRCUIT_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "zircuit-sentio",
    provider: "Sentio",
    url: "https://zircuit.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const ZIRCUIT_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(ZIRCUIT_MAINNET_REGISTRY);
