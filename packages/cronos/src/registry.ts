import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const CRONOS_RPC_URL = "https://evm.cronos.org";

export interface CronosPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.cronos.org/";
const chainlistSource = "https://chainlist.org/chain/25";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, and block-1 historical state). PublicNode prunes historical state and rejects earliest block tag.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

export const CRONOS_MAINNET_REGISTRY: readonly CronosPublicRpcEndpoint[] = [
  {
    id: "cronos-drpc",
    provider: "dRPC",
    url: "https://cronos.drpc.org",
    webSocketUrl: "wss://cronos.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/cronos-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "cronos-publicnode",
    provider: "PublicNode",
    url: "https://cronos-evm-rpc.publicnode.com",
    webSocketUrl: "wss://cronos-evm-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://cronos-evm.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "cronos-official",
    provider: "Cronos",
    url: CRONOS_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "cronos-vvs",
    provider: "VVS Finance",
    url: "https://rpc.vvs.finance",
    sourceUrls: [chainlistSource, "https://vvs.finance/"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const CRONOS_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(CRONOS_MAINNET_REGISTRY);
