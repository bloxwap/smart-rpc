import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const STABLE_RPC_URL = "https://rpc.stable.xyz";

export interface StablePublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.stable.xyz/";
const chainlistSource = "https://chainlist.org/chain/988";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans). Sentio and Tenderly serve archive reads; dRPC and Stable official prune historical state and reject earliest.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const STABLE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://stable-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: "https://stable-mainnet.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 1 },
  },
  {
    url: "https://stable.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
  {
    url: STABLE_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const STABLE_MAINNET_METADATA = [
  {
    id: "stable-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "stable-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://stable-mainnet.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/stable-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "stable-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://stable.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "stable-official",
    provider: "Stable",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly StablePublicRpcEndpoint[] =>
  STABLE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...STABLE_MAINNET_METADATA[index]!, ...endpoint }));

export const STABLE_MAINNET_REGISTRY: readonly StablePublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const STABLE_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(STABLE_MAINNET_RUNTIME_ENDPOINTS);
