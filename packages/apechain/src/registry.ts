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

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const APECHAIN_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://apechain.drpc.org",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: APECHAIN_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://apechain.calderachain.xyz/http",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const APECHAIN_MAINNET_METADATA = [
  {
    id: "apechain-drpc",
    provider: "dRPC",
    webSocketUrl: "wss://apechain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/apechain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
  },
  {
    id: "apechain-official",
    provider: "ApeChain",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "apechain-caldera",
    provider: "Caldera",
    webSocketUrl: "wss://apechain.calderachain.xyz/ws",
    sourceUrls: [chainlistSource, "https://docs.caldera.xyz/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly ApeChainPublicRpcEndpoint[] =>
  APECHAIN_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...APECHAIN_MAINNET_METADATA[index]!, ...endpoint }));

export const APECHAIN_MAINNET_REGISTRY: readonly ApeChainPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const APECHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(APECHAIN_MAINNET_RUNTIME_ENDPOINTS);
