import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ZORA_RPC_URL = "https://rpc.zora.energy";

export interface ZoraPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.zora.co/";
const chainlistSource = "https://chainlist.org/chain/7777777";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 archive state across both providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const ZORA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: ZORA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://zora.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
];

const ZORA_MAINNET_METADATA = [
  {
    id: "zora-official",
    provider: "Zora",
    webSocketUrl: "wss://rpc.zora.energy",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "zora-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://zora.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/zora-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ZoraPublicRpcEndpoint[] =>
  ZORA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...ZORA_MAINNET_METADATA[index]!, ...endpoint }));

export const ZORA_MAINNET_REGISTRY: readonly ZoraPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const ZORA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(ZORA_MAINNET_RUNTIME_ENDPOINTS);
