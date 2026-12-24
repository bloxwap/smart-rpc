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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const TEMPO_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://tempo-mainnet.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://tempo.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://tempo-rpc.publicnode.com",
    unsupportedMethods: ["eth_getLogs"],
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: TEMPO_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const TEMPO_MAINNET_METADATA = [
  {
    id: "tempo-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://tempo-mainnet.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/tempo-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "tempo-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://tempo.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "tempo-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://tempo-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://www.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "tempo-official",
    provider: "Tempo",
    webSocketUrl: "wss://rpc.tempo.xyz",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly TempoPublicRpcEndpoint[] =>
  TEMPO_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...TEMPO_MAINNET_METADATA[index]!, ...endpoint }));

export const TEMPO_MAINNET_REGISTRY: readonly TempoPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const TEMPO_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TEMPO_MAINNET_RUNTIME_ENDPOINTS);
