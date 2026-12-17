import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const RONIN_RPC_URL = "https://api.roninchain.com/rpc";

export interface RoninPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.roninchain.com/";
const chainlistSource = "https://chainlist.org/chain/2020";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized agreement). Tenderly serves full archive state while dRPC and Ronin public RPC prune old blocks; dRPC omits earliest.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

export const RONIN_MAINNET_REGISTRY: readonly RoninPublicRpcEndpoint[] = [
  {
    id: "ronin-drpc",
    provider: "dRPC",
    url: "https://ronin.drpc.org",
    webSocketUrl: "wss://ronin.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/ronin-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "ronin-official",
    provider: "Ronin",
    url: RONIN_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 3 },
  },
  {
    id: "ronin-tenderly",
    provider: "Tenderly",
    url: "https://ronin.gateway.tenderly.co",
    webSocketUrl: "wss://ronin.gateway.tenderly.co",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const RONIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(RONIN_MAINNET_REGISTRY);
