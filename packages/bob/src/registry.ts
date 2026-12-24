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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const BOB_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: BOB_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://bob.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://bob.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: "https://bob.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 1 },
  },
];

const BOB_MAINNET_METADATA = [
  {
    id: "bob-official",
    provider: "BOB",
    webSocketUrl: "wss://rpc.gobob.xyz",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "bob-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://bob.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/bob-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "bob-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "bob-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://bob.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly BobPublicRpcEndpoint[] =>
  BOB_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...BOB_MAINNET_METADATA[index]!, ...endpoint }));

export const BOB_MAINNET_REGISTRY: readonly BobPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BOB_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BOB_MAINNET_RUNTIME_ENDPOINTS);
