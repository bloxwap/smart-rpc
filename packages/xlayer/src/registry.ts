import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const XLAYER_RPC_URL = "https://rpc.xlayer.tech";
export const XLAYER_ALTERNATE_RPC_URL = "https://xlayerrpc.okx.com";

/** Documented public ceiling shared by the official URLs, per IP address. */
export const XLAYER_PUBLIC_RPC_BUDGET = { rps: 100, burst: 100 } as const;
export const XLAYER_PUBLIC_PROVIDER_GROUP = "xlayer-public";

/** Published URLs, not automatic pool members or a subscription capability promise. */
export const XLAYER_MAINNET_WEBSOCKET_ENDPOINTS = [
  "wss://xlayerws.okx.com",
  "wss://ws.xlayer.tech",
] as const;

/** Documented EVM methods; debug requests also require the endpoint's debug capability. */
export const XLAYER_PUBLIC_METHODS: readonly string[] = [
  "web3_clientVersion", "web3_sha3", "net_version", "eth_protocolVersion", "eth_syncing",
  "eth_gasPrice", "eth_blockNumber", "eth_chainId", "eth_getBalance", "eth_getStorageAt",
  "eth_getTransactionCount", "eth_getBlockTransactionCountByNumber", "eth_getBlockTransactionCountByHash",
  "eth_getCode", "eth_sign", "eth_sendTransaction", "eth_sendRawTransaction", "eth_call", "eth_estimateGas",
  "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getTransactionByHash",
  "eth_getTransactionByBlockHashAndIndex", "eth_getTransactionByBlockNumberAndIndex",
  "eth_getTransactionReceipt", "eth_newFilter", "eth_newBlockFilter", "eth_uninstallFilter",
  "eth_getFilterChanges", "eth_getLogs", "eth_getFilterLogs", "eth_getCompilers",
  "eth_getUncleCountByBlockHash", "eth_getUncleCountByBlockNumber", "eth_getUncleByBlockHashAndIndex",
  "eth_getUncleByBlockNumberAndIndex", "debug_traceBlockByHash", "debug_traceBlockByNumber",
  "debug_traceTransaction", "txpool_content",
];

export interface XLayerPublicEndpoint extends EthereumEndpointConfig {
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const xlayerBlockTags = ["latest", "pending"] as const;

const okxRuntime = (url: string): EthereumEndpointConfig => ({
  url,
  // Local defaults leave room for probes and other users of the same public IP.
  rps: 2,
  burst: 3,
  providerGroup: XLAYER_PUBLIC_PROVIDER_GROUP,
  providerBudget: XLAYER_PUBLIC_RPC_BUDGET,
  supportedMethods: XLAYER_PUBLIC_METHODS,
  capabilities: {
    // Live probes served state at block 1 and head-100k; latest stays unpinned.
    archive: true,
    blockTags: xlayerBlockTags,
    debug: false,
    trace: false,
    subscriptions: false,
    pinning: false,
    batch: false,
    // Observed: "block range greater than 100 max".
    maxLogBlockRange: 100,
  },
});

/** @internal Runtime-only X Layer defaults without documentation provenance metadata. */
export const XLAYER_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://xlayer-mainnet.rpc.sentio.xyz",
    capabilities: {
      archive: true,
      blockTags: xlayerBlockTags,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
      // Observed: "public eth_getLogs is limited to 1000 blocks".
      maxLogBlockRange: 1_000,
    },
  },
  {
    url: "https://xlayer.drpc.org",
    unsupportedMethods: [
      "eth_newFilter",
      "eth_newBlockFilter",
      "eth_newPendingTransactionFilter",
      "eth_getFilterChanges",
      "eth_getFilterLogs",
      "eth_uninstallFilter",
    ],
    capabilities: {
      archive: true,
      blockTags: xlayerBlockTags,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
      // Observed free-plan ceiling: 101 blocks pass, 102 return "ranges over 10000 blocks".
      maxLogBlockRange: 100,
    },
  },
  /* @__PURE__ */ okxRuntime(XLAYER_RPC_URL),
  /* @__PURE__ */ okxRuntime(XLAYER_ALTERNATE_RPC_URL),
];

const okxSources = [
  "https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information",
  "https://web3.okx.com/onchainos/dev-docs/xlayer/developer/rpc-endpoints/rpc-endpoints",
] as const;

const XLAYER_MAINNET_METADATA = [
  {
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/196",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    provider: "dRPC",
    sourceUrls: [
      "https://chainlist.org/chain/196",
      "https://drpc.org/chainlist/xlayer-mainnet-rpc",
      "https://drpc.org/docs/howitworks/ratelimiting",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    provider: "OKX",
    sourceUrls: okxSources,
    reviewedAt: "2026-12-08",
  },
  {
    provider: "OKX",
    sourceUrls: okxSources,
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly XLayerPublicEndpoint[] =>
  XLAYER_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...XLAYER_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Conservative client settings; unverified advanced features require explicit opt-in.
 * Archive flags and log ranges below come from live probes on 2026-11-08 (state at
 * block 1 and head-100k, and each provider's own range-limit error). Latest-state
 * pinning stays off, so these flags only open explicit historical reads.
 */
export const XLAYER_MAINNET_REGISTRY: readonly XLayerPublicEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const XLAYER_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(XLAYER_MAINNET_RUNTIME_ENDPOINTS);
