import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const APECHAIN_RPC_URL = "https://rpc.apechain.com";

export interface ApeChainPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.apechain.com/";
const chainlistSource = "https://chainlist.org/chain/33139";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized/earliest agreement, and block-1 historical state across all three providers).
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

export const APECHAIN_MAINNET_REGISTRY: readonly ApeChainPublicRpcEndpoint[] = [
  {
    id: "apechain-drpc",
    provider: "dRPC",
    url: "https://apechain.drpc.org",
    webSocketUrl: "wss://apechain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/apechain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    id: "apechain-official",
    provider: "ApeChain",
    url: APECHAIN_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "apechain-caldera",
    provider: "Caldera",
    url: "https://apechain.calderachain.xyz/http",
    webSocketUrl: "wss://apechain.calderachain.xyz/ws",
    sourceUrls: [chainlistSource, "https://docs.caldera.xyz/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const APECHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(APECHAIN_MAINNET_REGISTRY);
