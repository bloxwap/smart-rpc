import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MANTA_RPC_URL = "https://pacific-rpc.manta.network/http";

export interface MantaPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.manta.network/";
const chainlistSource = "https://chainlist.org/chain/169";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across all four providers). Pocket Network publishes 2,000 requests/IP/minute (rps: 33).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const MANTA_MAINNET_REGISTRY: readonly MantaPublicRpcEndpoint[] = [
  {
    id: "manta-official",
    provider: "Manta Network",
    url: MANTA_RPC_URL,
    webSocketUrl: "wss://pacific-rpc.manta.network/ws",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "manta-sentio",
    provider: "Sentio",
    url: "https://manta-pacific-mainnet.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    id: "manta-caldera",
    provider: "Caldera",
    url: "https://manta-pacific.calderachain.xyz/http",
    webSocketUrl: "wss://manta-pacific.calderachain.xyz/ws",
    sourceUrls: [chainlistSource, "https://docs.caldera.xyz/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "manta-pocket",
    provider: "Pocket Network",
    url: "https://manta.api.pocket.network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
    rps: 33,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MANTA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MANTA_MAINNET_REGISTRY);
