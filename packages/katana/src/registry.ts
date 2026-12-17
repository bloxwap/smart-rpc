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

export const KATANA_MAINNET_REGISTRY: readonly KatanaPublicRpcEndpoint[] = [
  {
    id: "katana-katanarpc",
    provider: "Katana RPC",
    url: "https://rpc.katanarpc.com",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "katana-official",
    provider: "Katana",
    url: KATANA_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "katana-sentio",
    provider: "Sentio",
    url: "https://katana.rpc.sentio.xyz",
    sourceUrls: [chainlistSource, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 10 },
  },
  {
    id: "katana-drpc",
    provider: "dRPC",
    url: "https://katana.drpc.org",
    webSocketUrl: "wss://katana.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/katana-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const KATANA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(KATANA_MAINNET_REGISTRY);
