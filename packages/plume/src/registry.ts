import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const PLUME_RPC_URL = "https://rpc.plume.org";

export interface PlumePublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.plume.org/";
const chainlistSource = "https://chainlist.org/chain/98866";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement). dRPC prunes early historical state while Plume official serves archive reads.
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const PLUME_MAINNET_REGISTRY: readonly PlumePublicRpcEndpoint[] = [
  {
    id: "plume-drpc",
    provider: "dRPC",
    url: "https://plume-mainnet.drpc.org",
    webSocketUrl: "wss://plume-mainnet.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/plume-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "plume-official",
    provider: "Plume",
    url: PLUME_RPC_URL,
    webSocketUrl: "wss://rpc.plume.org",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const PLUME_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(PLUME_MAINNET_REGISTRY);
