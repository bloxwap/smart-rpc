import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const BOB_RPC_URL = "https://rpc.gobob.xyz";

export interface BobPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.gobob.xyz/";
const chainlistSource = "https://chainlist.org/chain/60808";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across all four providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const BOB_MAINNET_REGISTRY: readonly BobPublicRpcEndpoint[] = [
  {
    id: "bob-official",
    provider: "BOB",
    url: BOB_RPC_URL,
    webSocketUrl: "wss://rpc.gobob.xyz",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "bob-drpc",
    provider: "dRPC",
    url: "https://bob.drpc.org",
    webSocketUrl: "wss://bob.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/bob-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "bob-sentio",
    provider: "Sentio",
    url: "https://bob.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    id: "bob-tenderly",
    provider: "Tenderly",
    url: "https://bob.gateway.tenderly.co",
    webSocketUrl: "wss://bob.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 1 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BOB_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BOB_MAINNET_REGISTRY);
