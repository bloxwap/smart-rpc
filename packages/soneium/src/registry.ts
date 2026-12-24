import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const SONEIUM_RPC_URL = "https://rpc.soneium.org";

export interface SoneiumPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.soneium.org/";
const chainlistSource = "https://chainlist.org/chain/1868";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 historical state). PublicNode prunes historical state.
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const SONEIUM_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://soneium.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://soneium.gateway.tenderly.co",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://soneium-mainnet.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: SONEIUM_RPC_URL,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://soneium-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
];

const SONEIUM_MAINNET_METADATA = [
  {
    id: "soneium-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://soneium.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/soneium-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "soneium-tenderly",
    provider: "Tenderly",
    webSocketUrl: "wss://soneium.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "soneium-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "soneium-official",
    provider: "Soneium",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "soneium-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://soneium-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://soneium.publicnode.com/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly SoneiumPublicRpcEndpoint[] =>
  SONEIUM_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...SONEIUM_MAINNET_METADATA[index]!, ...endpoint }));

export const SONEIUM_MAINNET_REGISTRY: readonly SoneiumPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SONEIUM_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SONEIUM_MAINNET_RUNTIME_ENDPOINTS);
