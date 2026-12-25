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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const METIS_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: METIS_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://metis.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://metis-public.nodies.app",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
  {
    url: "https://metis.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: "https://metis.api.pocket.network",
    rps: 33,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const METIS_MAINNET_METADATA = [
  {
    id: "metis-official",
    provider: "Metis",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "metis-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://metis.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/metis-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "metis-nodies",
    provider: "Nodies",
    sourceUrls: [chainlistSource, "https://www.nodies.app/"],
    reviewedAt,
  },
  {
    id: "metis-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "metis-pocket",
    provider: "Pocket Network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly MetisPublicRpcEndpoint[] =>
  METIS_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...METIS_MAINNET_METADATA[index]!, ...endpoint }));

export const METIS_MAINNET_REGISTRY: readonly MetisPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const METIS_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(METIS_MAINNET_RUNTIME_ENDPOINTS);
