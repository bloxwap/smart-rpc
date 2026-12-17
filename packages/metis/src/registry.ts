import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const METIS_RPC_URL = "https://andromeda.metis.io";

export interface MetisPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.metis.io/";
const chainlistSource = "https://chainlist.org/chain/1088";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, and block-1 archive state across all five providers). Pocket Network publishes 2,000 requests/IP/minute (rps: 33). Finalized is omitted because Nodies reported a lagging finalized marker.
 */
const blockTags = ["latest","pending","safe","earliest"] as const;

export const METIS_MAINNET_REGISTRY: readonly MetisPublicRpcEndpoint[] = [
  {
    id: "metis-official",
    provider: "Metis",
    url: METIS_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "metis-drpc",
    provider: "dRPC",
    url: "https://metis.drpc.org",
    webSocketUrl: "wss://metis.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/metis-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "metis-nodies",
    provider: "Nodies",
    url: "https://metis-public.nodies.app",
    sourceUrls: [chainlistSource, "https://www.nodies.app/"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
  {
    id: "metis-sentio",
    provider: "Sentio",
    url: "https://metis.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    id: "metis-pocket",
    provider: "Pocket Network",
    url: "https://metis.api.pocket.network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
    rps: 33,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const METIS_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(METIS_MAINNET_REGISTRY);
