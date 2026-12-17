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

export const LINEA_MAINNET_REGISTRY: readonly LineaPublicRpcEndpoint[] = [
  {
    id: "linea-drpc",
    provider: "dRPC",
    url: "https://linea.drpc.org",
    webSocketUrl: "wss://linea.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/linea-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "linea-sentio",
    provider: "Sentio",
    url: "https://linea.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "linea-official",
    provider: "Linea",
    url: LINEA_RPC_URL,
    webSocketUrl: "wss://rpc.linea.build",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "linea-publicnode",
    provider: "PublicNode",
    url: "https://linea-rpc.publicnode.com",
    webSocketUrl: "wss://linea-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://linea.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10, maxLogBlockRange: 100 },
  },
  {
    id: "linea-tenderly",
    provider: "Tenderly",
    url: "https://linea.gateway.tenderly.co",
    webSocketUrl: "wss://linea.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const LINEA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(LINEA_MAINNET_REGISTRY);
