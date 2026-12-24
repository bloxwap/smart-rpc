import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const UNICHAIN_RPC_URL = "https://mainnet.unichain.org";

export interface UnichainPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.unichain.org/";
const chainlistSource = "https://chainlist.org/chain/130";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, and distinct historical state at block 1).
 * Providers disagreed on the finalized head during review, so blockTags stay on
 * latest/pending by default.
 */
const blockTags = ["latest", "pending"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const UNICHAIN_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: UNICHAIN_RPC_URL,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://unichain.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://unichain-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: "https://unichain.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5 },
  },
  {
    url: "https://unichain-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const UNICHAIN_MAINNET_METADATA = [
  {
    id: "unichain-official",
    provider: "Unichain",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
  {
    id: "unichain-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://unichain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/unichain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "unichain-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "unichain-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://unichain.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "unichain-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://unichain-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://unichain.publicnode.com/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly UnichainPublicRpcEndpoint[] =>
  UNICHAIN_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...UNICHAIN_MAINNET_METADATA[index]!, ...endpoint }));

export const UNICHAIN_MAINNET_REGISTRY: readonly UnichainPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const UNICHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(UNICHAIN_MAINNET_RUNTIME_ENDPOINTS);
