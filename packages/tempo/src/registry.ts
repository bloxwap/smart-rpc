import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const TEMPO_RPC_URL = "https://rpc.tempo.xyz";

export interface TempoPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.tempo.xyz/";
const chainlistSource = "https://chainlist.org/chain/4217";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, deterministic safe/finalized tags, and distinct
 * historical nonces at block 1 and mid-history). PublicNode requires a personal token for
 * archive state and rejects keyless eth_getLogs.
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

export const TEMPO_MAINNET_REGISTRY: readonly TempoPublicRpcEndpoint[] = [
  {
    id: "tempo-drpc",
    provider: "dRPC",
    url: "https://tempo-mainnet.drpc.org",
    webSocketUrl: "wss://tempo-mainnet.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/tempo-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "tempo-tenderly",
    provider: "Tenderly",
    url: "https://tempo.gateway.tenderly.co",
    webSocketUrl: "wss://tempo.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "tempo-publicnode",
    provider: "PublicNode",
    url: "https://tempo-rpc.publicnode.com",
    webSocketUrl: "wss://tempo-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://www.publicnode.com/"],
    reviewedAt,
    unsupportedMethods: ["eth_getLogs"],
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "tempo-official",
    provider: "Tempo",
    url: TEMPO_RPC_URL,
    webSocketUrl: "wss://rpc.tempo.xyz",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const TEMPO_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TEMPO_MAINNET_REGISTRY);
