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

export const UNICHAIN_MAINNET_REGISTRY: readonly UnichainPublicRpcEndpoint[] = [
  {
    id: "unichain-official",
    provider: "Unichain",
    url: UNICHAIN_RPC_URL,
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "unichain-drpc",
    provider: "dRPC",
    url: "https://unichain.drpc.org",
    webSocketUrl: "wss://unichain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/unichain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "unichain-sentio",
    provider: "Sentio",
    url: "https://unichain-mainnet.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 100 },
  },
  {
    id: "unichain-tenderly",
    provider: "Tenderly",
    url: "https://unichain.gateway.tenderly.co",
    webSocketUrl: "wss://unichain.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5 },
  },
  {
    id: "unichain-publicnode",
    provider: "PublicNode",
    url: "https://unichain-rpc.publicnode.com",
    webSocketUrl: "wss://unichain-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://unichain.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const UNICHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(UNICHAIN_MAINNET_REGISTRY);
