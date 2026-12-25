import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const BOBA_RPC_URL = "https://mainnet.boba.network";

export interface BobaPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.boba.network/";
const chainlistSource = "https://chainlist.org/chain/288";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, batching, log spans, safe/finalized agreement, and block-1 archive state across all three providers). Tenderly omitted earliest, so earliest is excluded from default blockTags.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const BOBA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://gateway.tenderly.co/public/boba-ethereum",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 5 },
  },
  {
    url: BOBA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://boba-mainnet.g.alchemy.com/public",
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 10 },
  },
];

const BOBA_MAINNET_METADATA = [
  {
    id: "boba-tenderly",
    provider: "Tenderly",
    sourceUrls: [chainlistSource, "https://docs.tenderly.co/node-rpc/rpc-reference"],
    reviewedAt,
  },
  {
    id: "boba-official",
    provider: "Boba Network",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "boba-alchemy",
    provider: "Alchemy Public",
    sourceUrls: [chainlistSource, "https://docs.alchemy.com/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly BobaPublicRpcEndpoint[] =>
  BOBA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...BOBA_MAINNET_METADATA[index]!, ...endpoint }));

export const BOBA_MAINNET_REGISTRY: readonly BobaPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BOBA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BOBA_MAINNET_RUNTIME_ENDPOINTS);
