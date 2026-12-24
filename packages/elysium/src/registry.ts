import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ELYSIUM_RPC_URL = "https://rpc.elysium.kinetiq.xyz";

export interface ElysiumPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://elysium.kinetiq.xyz/docs/what-is-elysium";
const chainlistSource = "https://chainlist.org/chain/99901";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, safe/finalized agreement, and distinct historical
 * contract state at block 1 vs latest). PublicNode prunes historical state.
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const ELYSIUM_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://elysium.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://elysium-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: ELYSIUM_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const ELYSIUM_MAINNET_METADATA = [
  {
    id: "elysium-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://elysium.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/elysium-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "elysium-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://elysium-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://www.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "elysium-official",
    provider: "Elysium",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ElysiumPublicRpcEndpoint[] =>
  ELYSIUM_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...ELYSIUM_MAINNET_METADATA[index]!, ...endpoint }));

export const ELYSIUM_MAINNET_REGISTRY: readonly ElysiumPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const ELYSIUM_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(ELYSIUM_MAINNET_RUNTIME_ENDPOINTS);
