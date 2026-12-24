import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ETHERLINK_RPC_URL = "https://node.mainnet.etherlink.com";
/** Restricted to eth_sendRawTransaction and eth_blockNumber; not a pool endpoint. */
export const ETHERLINK_RELAY_URL = "https://relay.mainnet.etherlink.com";

/** Documented Etherlink ceilings, reused as conservative default-pool limits. */
export const ETHERLINK_PUBLIC_LIMITS = {
  requestsPerMinute: 1_000,
  maxLogBlockRange: 500,
  maxLogResults: 5_000,
} as const;

export interface EtherlinkPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  readonly limits: typeof ETHERLINK_PUBLIC_LIMITS;
}

/** Disabled filters (-32075) plus eth_getProof (-32004 "Method not supported") on every keyless endpoint. */
const UNSUPPORTED_METHODS: readonly string[] = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
  "eth_getProof",
];

/**
 * Etherlink nodes reject `safe` with terminal -32600, and answer `finalized`,
 * `pending` and `earliest` for blocks and state (live probes 2026-11-08).
 */
const VERIFIED_BLOCK_TAGS = ["latest", "pending", "finalized", "earliest"] as const;

const etherlinkCapabilities = {
  archive: true,
  blockTags: VERIFIED_BLOCK_TAGS,
  pinning: false,
  batch: false,
  debug: false,
  trace: false,
  subscriptions: false,
  maxLogBlockRange: 500,
} as const;

/** @internal Runtime-only Etherlink defaults without documentation provenance metadata. */
export const ETHERLINK_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://etherlink.rpc.sentio.xyz",
    unsupportedMethods: UNSUPPORTED_METHODS,
    rps: 16,
    burst: 4,
    providerGroup: "etherlink-sentio-public",
    providerBudget: { rps: 16, burst: 4 },
    capabilities: etherlinkCapabilities,
  },
  {
    url: "https://rpc.ankr.com/etherlink_mainnet",
    unsupportedMethods: UNSUPPORTED_METHODS,
    rps: 16,
    burst: 4,
    providerGroup: "etherlink-ankr-public",
    providerBudget: { rps: 16, burst: 4 },
    capabilities: etherlinkCapabilities,
  },
  {
    url: ETHERLINK_RPC_URL,
    unsupportedMethods: UNSUPPORTED_METHODS,
    rps: 16,
    burst: 4,
    providerGroup: "etherlink-public",
    providerBudget: { rps: 16, burst: 4 },
    capabilities: etherlinkCapabilities,
  },
];

const ETHERLINK_MAINNET_METADATA = [
  {
    id: "etherlink-sentio-public",
    provider: "Sentio",
    sourceUrls: [
      "https://docs.sentio.xyz/docs/supported-network",
      "https://chainlist.org/chain/42793",
    ],
    reviewedAt: "2026-12-08",
    limits: ETHERLINK_PUBLIC_LIMITS,
  },
  {
    id: "etherlink-ankr-public",
    provider: "Ankr",
    sourceUrls: [
      "https://chainlist.org/chain/42793",
      "https://www.ankr.com/docs/rpc-service/chains/chains-api/etherlink/",
    ],
    reviewedAt: "2026-12-08",
    limits: ETHERLINK_PUBLIC_LIMITS,
  },
  {
    id: "etherlink-mainnet",
    provider: "Etherlink",
    sourceUrls: [
      "https://docs.etherlink.com/evm/get-started/network-information/",
      "https://docs.etherlink.com/evm/tools/node-providers/",
      "https://chainlist.org/chain/42793",
    ],
    reviewedAt: "2026-12-08",
    limits: ETHERLINK_PUBLIC_LIMITS,
  },
] as const;

const buildRegistry = (): readonly EtherlinkPublicRpcEndpoint[] =>
  ETHERLINK_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...ETHERLINK_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * The 16 requests/second, burst 4 client budget stays below 1000/minute.
 * `archive` is true only where state at block 1 was served in live probes.
 * Other optional capabilities stay disabled until a provider is verified.
 *
 * dRPC (`etherlink.drpc.org`) was removed on 2026-11-08. Its reported head froze
 * for about 25 seconds at a time, reaching 21 blocks behind, in three separate
 * runs. Its free tier also rejects batches larger than 3 and log ranges over
 * about 100 blocks.
 */
export const ETHERLINK_MAINNET_REGISTRY: readonly EtherlinkPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const ETHERLINK_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(ETHERLINK_MAINNET_RUNTIME_ENDPOINTS);
