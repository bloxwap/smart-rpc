import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const WORLDCHAIN_RPC_URL = "https://worldchain-mainnet.g.alchemy.com/public";

export interface WorldchainPublicRpcEndpoint extends EthereumEndpointConfig {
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

const officialSource = "https://docs.world.org/world-chain";
const chainlistSource = "https://chainlist.org/chain/480";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity,
 * balance, eth_call, batching, log spans, safe/finalized agreement, and distinct historical
 * nonces at block 1 and mid-history). Smaller list is intentional: other Chainlist candidates
 * returned 404 or failed concurrent burst checks.
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

export const WORLDCHAIN_MAINNET_REGISTRY: readonly WorldchainPublicRpcEndpoint[] = [
  {
    id: "worldchain-official",
    provider: "World Chain",
    url: WORLDCHAIN_RPC_URL,
    webSocketUrl: "wss://worldchain-mainnet.g.alchemy.com/public",
    sourceUrls: [officialSource, chainlistSource],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10, maxLogBlockRange: 100 },
  },
  {
    id: "worldchain-drpc",
    provider: "dRPC",
    url: "https://worldchain.drpc.org",
    webSocketUrl: "wss://worldchain.drpc.org",
    sourceUrls: [chainlistSource, "https://drpc.org/chainlist/worldchain-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting"],
    reviewedAt,
    unsupportedMethods: filterMethods,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const WORLDCHAIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(WORLDCHAIN_MAINNET_REGISTRY);
