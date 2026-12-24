import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const BERACHAIN_RPC_URL = "https://rpc.berachain.com";

export interface BerachainPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.berachain.com/";
const chainlistSource = "https://chainlist.org/chain/80094";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, CometBFT safe/finalized agreement, and distinct
 * historical contract state at block 1 vs latest). PublicNode prunes historical state.
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const BERACHAIN_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://berachain.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: "https://berachain.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: BERACHAIN_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://berachain-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://berachain.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const BERACHAIN_MAINNET_METADATA = [
  {
    id: "berachain-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "berachain-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://berachain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/berachain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "berachain-official",
    provider: "Berachain",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
  {
    id: "berachain-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://berachain-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://berachain.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "berachain-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://berachain.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly BerachainPublicRpcEndpoint[] =>
  BERACHAIN_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...BERACHAIN_MAINNET_METADATA[index]!, ...endpoint }));

export const BERACHAIN_MAINNET_REGISTRY: readonly BerachainPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BERACHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BERACHAIN_MAINNET_RUNTIME_ENDPOINTS);
