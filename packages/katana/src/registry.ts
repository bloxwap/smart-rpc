import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const KATANA_RPC_URL = "https://rpc.katana.network";

export interface KatanaPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://katana.network/";
const chainlistSource = "https://chainlist.org/chain/747474";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, finalized/earliest agreement, and block-1 historical state). Providers reported slightly different safe heights, so safe is omitted from blockTags.
 */
const blockTags = ["latest","pending","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const KATANA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://rpc.katanarpc.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: KATANA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://katana.rpc.sentio.xyz",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    url: "https://katana.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
];

const KATANA_MAINNET_METADATA = [
  {
    id: "katana-katanarpc",
    provider: "Katana RPC",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "katana-official",
    provider: "Katana",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "katana-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
  },
  {
    id: "katana-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://katana.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/katana-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly KatanaPublicRpcEndpoint[] =>
  KATANA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...KATANA_MAINNET_METADATA[index]!, ...endpoint }));

export const KATANA_MAINNET_REGISTRY: readonly KatanaPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const KATANA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(KATANA_MAINNET_RUNTIME_ENDPOINTS);
