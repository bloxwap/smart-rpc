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

export const SONIC_MAINNET_REGISTRY: readonly SonicPublicRpcEndpoint[] = [
  {
    id: "sonic-drpc",
    provider: "dRPC",
    url: "https://sonic.drpc.org",
    webSocketUrl: "wss://sonic.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/sonic-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "sonic-sentio",
    provider: "Sentio",
    url: "https://sonic-mainnet.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "sonic-tenderly",
    provider: "Tenderly",
    url: "https://sonic.gateway.tenderly.co",
    webSocketUrl: "wss://sonic.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 5 },
  },
  {
    id: "sonic-publicnode",
    provider: "PublicNode",
    url: "https://sonic-rpc.publicnode.com",
    webSocketUrl: "wss://sonic-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://sonic.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "sonic-official",
    provider: "Sonic Labs",
    url: SONIC_RPC_URL,
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    capabilities: { blockTags, archive: true, debug: false, trace: false, subscriptions: false, pinning: false, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SONIC_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SONIC_MAINNET_REGISTRY);
