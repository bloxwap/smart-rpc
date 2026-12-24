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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const MANTA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: MANTA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://manta-pacific-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: "https://manta-pacific.calderachain.xyz/http",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://manta.api.pocket.network",
    rps: 33,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const MANTA_MAINNET_METADATA = [
  {
    id: "manta-official",
    provider: "Manta Network",
    webSocketUrl: "wss://pacific-rpc.manta.network/ws",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "manta-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "manta-caldera",
    provider: "Caldera",
    webSocketUrl: "wss://manta-pacific.calderachain.xyz/ws",
    sourceUrls: [chainlistSource, "https://docs.caldera.xyz/"],
    reviewedAt,
  },
  {
    id: "manta-pocket",
    provider: "Pocket Network",
    sourceUrls: [chainlistSource, "https://pocket.network/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly MantaPublicRpcEndpoint[] =>
  MANTA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...MANTA_MAINNET_METADATA[index]!, ...endpoint }));

export const MANTA_MAINNET_REGISTRY: readonly MantaPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const MANTA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(MANTA_MAINNET_RUNTIME_ENDPOINTS);
