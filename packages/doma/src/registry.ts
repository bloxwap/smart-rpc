import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const DOMA_RPC_URL = "https://rpc.doma.xyz";

export interface DomaPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://doma.xyz/";
const chainlistSource = "https://chainlist.org/chain/97477";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across both providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const DOMA_MAINNET_REGISTRY: readonly DomaPublicRpcEndpoint[] = [
  {
    id: "doma-official",
    provider: "Doma",
    url: DOMA_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "doma-drpc",
    provider: "dRPC",
    url: "https://doma.drpc.org",
    webSocketUrl: "wss://doma.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/doma-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const DOMA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(DOMA_MAINNET_REGISTRY);
