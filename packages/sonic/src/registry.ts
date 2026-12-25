import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const SONIC_RPC_URL = "https://rpc.soniclabs.com";

export interface SonicPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.soniclabs.com/";
const chainlistSource = "https://chainlist.org/chain/146";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and distinct
 * historical state at block 1 across all five providers).
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const SONIC_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://sonic.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://sonic-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    url: "https://sonic.gateway.tenderly.co",
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 5 },
  },
  {
    url: "https://sonic-rpc.publicnode.com",
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: SONIC_RPC_URL,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
];

const SONIC_MAINNET_METADATA = [
  {
    id: "sonic-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://sonic.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/sonic-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "sonic-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "sonic-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://sonic.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "sonic-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://sonic-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://sonic.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "sonic-official",
    provider: "Sonic Labs",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly SonicPublicRpcEndpoint[] =>
  SONIC_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...SONIC_MAINNET_METADATA[index]!, ...endpoint }));

export const SONIC_MAINNET_REGISTRY: readonly SonicPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SONIC_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SONIC_MAINNET_RUNTIME_ENDPOINTS);
