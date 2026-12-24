import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const LINEA_RPC_URL = "https://rpc.linea.build";

export interface LineaPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.linea.build/";
const chainlistSource = "https://chainlist.org/chain/59144";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, and distinct historical state at block 1).
 * Providers disagreed on safe/finalized block numbers during review, so blockTags stay on
 * latest/pending by default.
 */
const blockTags = ["latest", "pending"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const LINEA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://linea.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://linea.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: LINEA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://linea-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10, maxLogBlockRange: 100 },
  },
  {
    url: "https://linea.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const LINEA_MAINNET_METADATA = [
  {
    id: "linea-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://linea.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/linea-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "linea-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "linea-official",
    provider: "Linea",
    webSocketUrl: "wss://rpc.linea.build",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
  {
    id: "linea-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://linea-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://linea.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "linea-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://linea.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly LineaPublicRpcEndpoint[] =>
  LINEA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...LINEA_MAINNET_METADATA[index]!, ...endpoint }));

export const LINEA_MAINNET_REGISTRY: readonly LineaPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const LINEA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(LINEA_MAINNET_RUNTIME_ENDPOINTS);
