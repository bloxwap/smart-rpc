import type { PublicRpcEndpoint } from "@smart-rpc/core";
import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

import rawMainnetRanking from "../registry/mainnet.json" with { type: "json" };
import { assertMainnetRegistryFile } from "./registry/data.js";
import { endpointKey, MAX_ELIGIBLE_MEDIAN_LAG, type RegistryRanking } from "./registry/policy.js";

/** Public endpoint with capabilities and its latest persisted registry ranking. */
export interface HyperEvmPublicEndpoint extends PublicRpcEndpoint, RegistryRanking {
  readonly capabilities: NonNullable<EthereumEndpointConfig["capabilities"]>;
  /** Separately verified public WebSocket URL, when available; never synthesized from HTTP. */
  readonly websocketUrl?: string | undefined;
}

/** Read-only HyperEVM extensions; their parameters and result fields pass through unchanged. */
export const HYPEREVM_SAFE_METHODS: readonly string[] = [
  "eth_bigBlockGasPrice",
  "eth_usingBigBlocks",
  "eth_getSystemTxsByBlockHash",
  "eth_getSystemTxsByBlockNumber",
];

/**
 * Public defaults enable only documented or live-verified state access. Operators may
 * opt in to additional capabilities on explicitly configured archive or dedicated nodes.
 */
const publicCapabilities: NonNullable<EthereumEndpointConfig["capabilities"]> = {
  archive: false,
  pinning: false,
  blockTags: ["latest"],
  subscriptions: false,
  batch: false,
  debug: false,
  trace: false,
};

/** Official RPC restrictions, also applied when its URL is explicitly supplied. */
export const HYPEREVM_OFFICIAL_CAPABILITIES: NonNullable<EthereumEndpointConfig["capabilities"]> = {
  archive: false,
  pinning: false,
  blockTags: ["latest"],
  subscriptions: false,
  batch: false,
  debug: false,
  trace: false,
  maxLogBlockRange: 50,
  maxLogTopics: 4,
};

/** Official HyperEVM mainnet HTTP RPC. */
export const HYPEREVM_RPC_URL = "https://rpc.hyperliquid.xyz/evm";

/** Official HyperEVM testnet HTTP RPC. */
export const HYPEREVM_TESTNET_RPC_URL = "https://rpc.hyperliquid-testnet.xyz/evm";

const reviewedAt = "2026-12-08";

/**
 * Budget for community endpoints that publish no numeric limit and answered 300 of 300
 * eth_getBalance reads at 5 requests/second over 60 seconds on 2026-11-27. The budget stays
 * below that measured rate; a 429 still cuts it at runtime. Stakely drew HTTP 429 after about
 * 33 seconds of the same load and the official RPC publishes 100 requests/minute, so neither
 * uses it.
 */
const SOAKED_BUDGET = { rps: 4, burst: 8 } as const;

/**
 * dRPC's free plan accepted 100-block log ranges and rejected larger spans with code 35
 * ("ranges over 100 blocks are not supported on free plan") and 3-item HTTP batches (code 31
 * above 3), re-verified on 2026-12-03. dRPC mainnet returned 5/5 repeatable historical WHYPE
 * balances at blocks 1 and 1,000,000, so it enables archive; testnet refuses numeric state.
 */
const DRPC_FREE_LOG_BLOCK_RANGE = 100;
const DRPC_FREE_BATCH_SIZE = 3;

/** dRPC disables stateful filter methods on public endpoints. */
const drpcUnsupportedMethods: readonly string[] = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
];

type MainnetRuntimeSource = Pick<
  HyperEvmPublicEndpoint,
  "url" | "capabilities" | "rps" | "burst" | "unsupportedMethods"
>;

type MainnetMetadata = Pick<
  HyperEvmPublicEndpoint,
  "id" | "provider" | "sourceUrls" | "reviewedAt" | "websocketUrl"
>;

function buildMainnetRuntimeSources(): readonly MainnetRuntimeSource[] {
  /**
   * Community nodes that rejected eth_getLogs above 1,000 blocks ("query exceeds max block
   * range 1000") and answered historical eth_getBalance from latest state (Hypurrscan) or
   * inconsistently across mixed upstreams (Stakely), re-verified on 2026-12-03.
   */
  const communityLogCapabilities: NonNullable<EthereumEndpointConfig["capabilities"]> = {
    ...publicCapabilities,
    maxLogBlockRange: 1_000,
  };
  /**
   * Archive nodes verified on 2026-12-03 with five repeated historical WHYPE balance reads at
   * blocks 1 and 1,000,000, 10-item JSON-RPC batches, and 10,000-block log queries.
   * Pinning stays off on public defaults; callers can opt in on dedicated nodes.
   */
  const archiveBatchCapabilities: NonNullable<EthereumEndpointConfig["capabilities"]> = {
    ...publicCapabilities,
    archive: true,
    batch: true,
    maxBatchSize: 10,
    maxLogBlockRange: 10_000,
  };
  return [
    {
      url: "https://hyperevm.rpc.sentio.xyz",
      // Live-verified 2026-12-08: ~54ms reads, 8/8 burst stability, distinct historical WHYPE archive
      // balances at blocks 1 and 1,000,000, 5-item JSON-RPC batches, and 1,000-block log span.
      // Does not execute HyperCore read precompiles (0x...0800-0x...08ff) or HyperEVM extensions, so
      // precompiles: false and unsupportedMethods route those calls directly to capable peers.
      capabilities: {
        ...publicCapabilities,
        archive: true,
        precompiles: false,
        batch: true,
        maxBatchSize: 5,
        maxLogBlockRange: 1_000,
      },
      ...SOAKED_BUDGET,
      unsupportedMethods: HYPEREVM_SAFE_METHODS,
    },
    {
      url: HYPEREVM_RPC_URL,
      capabilities: HYPEREVM_OFFICIAL_CAPABILITIES,
      rps: 1.5,
      burst: 3,
    },
    {
      url: "https://rpc.hypurrscan.io",
      capabilities: { ...communityLogCapabilities, batch: true, maxBatchSize: 10 },
      ...SOAKED_BUDGET,
    },
    {
      url: "https://hyperliquid.drpc.org",
      capabilities: {
        ...publicCapabilities,
        archive: true,
        batch: true,
        maxBatchSize: DRPC_FREE_BATCH_SIZE,
        maxLogBlockRange: DRPC_FREE_LOG_BLOCK_RANGE,
      },
      ...SOAKED_BUDGET,
      // Live-verified 2026-12-03: dRPC mainnet rejects all four HyperEVM extension methods with -32601.
      unsupportedMethods: [...drpcUnsupportedMethods, ...HYPEREVM_SAFE_METHODS],
    },
    {
      url: "https://hyperliquid-json-rpc.stakely.io",
      // Demoted out of the default mainnet pool: live checks saw HTTP 500s, 52-66 block lag
      // spikes across mixed upstreams, and a rolling 5.5-block median lag above MAX_ELIGIBLE_MEDIAN_LAG.
      capabilities: communityLogCapabilities,
      rps: 1,
      burst: 2,
    },
    {
      url: "https://hyperliquid-rpc.publicnode.com",
      capabilities: archiveBatchCapabilities,
      ...SOAKED_BUDGET,
    },
    {
      url: "https://rpc.purroofgroup.com",
      // Published as a free archive RPC ("currently rate-limited due to high demand", without a number).
      // Verified on 2026-12-03 for 5/5 historical archive state, 10,000-block logs, 10-item batches,
      // and WSS newHeads; rejects the four HyperEVM extension methods with -32601.
      capabilities: archiveBatchCapabilities,
      rps: 3,
      burst: 6,
      unsupportedMethods: HYPEREVM_SAFE_METHODS,
    },
    {
      url: "https://hyperliquid.api.pocket.network",
      // Published keyless limit: 2,000 requests/minute/IP (~33 rps). Passed 75/75 reads at 5 rps,
      // HyperCore precompile, all four HyperEVM extensions, 5/5 archive checks, 10,000-block logs,
      // and 10-item batches on 2026-12-03. Budget stays conservative below the published ceiling.
      capabilities: archiveBatchCapabilities,
      rps: 10,
      burst: 20,
    },
  ];
}

/**
 * Source-backed mainnet provenance metadata. Ranking data lives separately so scheduled
 * probes cannot rewrite capabilities, provenance, or conservative budgets.
 */
const mainnetMetadata: readonly MainnetMetadata[] = [
  {
    id: "sentio-mainnet",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/999",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt,
  },
  {
    id: "hyperliquid-mainnet",
    provider: "Hyperliquid",
    sourceUrls: [
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm",
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc",
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits",
    ],
    reviewedAt,
  },
  {
    id: "hypurrscan-mainnet",
    provider: "Hypurrscan",
    sourceUrls: ["https://hyperliquid.gitbook.io/hyperliquid-docs/builder-tools/hyperevm-tools"],
    reviewedAt,
  },
  {
    id: "drpc-mainnet",
    websocketUrl: "wss://hyperliquid.drpc.org",
    provider: "dRPC",
    sourceUrls: [
      "https://blog.drpc.org/drpc-adds-support-for-hyperliquid-rpc/",
      "https://drpc.org/docs/howitworks/ratelimiting",
    ],
    reviewedAt,
  },
  {
    id: "stakely-mainnet",
    provider: "Stakely",
    sourceUrls: ["https://stakely.io/web3-api-load-balancer/hyperliquid"],
    reviewedAt,
  },
  {
    id: "publicnode-mainnet",
    websocketUrl: "wss://hyperliquid-rpc.publicnode.com",
    provider: "PublicNode",
    sourceUrls: ["https://publicnode.com/"],
    reviewedAt,
  },
  {
    id: "purroof-mainnet",
    websocketUrl: "wss://rpc.purroofgroup.com",
    provider: "Purroof Group",
    sourceUrls: ["https://www.purroofgroup.com/"],
    reviewedAt,
  },
  {
    id: "pocket-mainnet",
    provider: "Pocket Network",
    sourceUrls: [
      "https://docs.pocket.network/developers/supported-chains/",
      "https://api.pocket.network/",
    ],
    reviewedAt,
  },
];

interface RankedMainnetRuntime extends MainnetRuntimeSource, RegistryRanking {
  readonly sourceIndex: number;
}

function mergeRankedMainnet(): readonly RankedMainnetRuntime[] {
  const mainnetRuntimeSources = buildMainnetRuntimeSources();
  assertMainnetRegistryFile(rawMainnetRanking);
  const rankingByUrl = new Map(rawMainnetRanking.endpoints.map((row) => [endpointKey(row.url), row]));
  if (rankingByUrl.size !== mainnetRuntimeSources.length) {
    throw new Error("HyperEVM ranking data and source registry contain different endpoint counts.");
  }

  const merged: RankedMainnetRuntime[] = mainnetRuntimeSources.map((source, sourceIndex) => {
    const key = endpointKey(source.url);
    const ranking = rankingByUrl.get(key);
    if (!ranking) throw new Error(`HyperEVM ranking data is missing ${source.url}.`);
    rankingByUrl.delete(key);
    if ((ranking.stats?.medianLag ?? 0) > MAX_ELIGIBLE_MEDIAN_LAG) {
      return { ...source, ...ranking, eligible: false, weight: 0, rank: null, sourceIndex };
    }
    return { ...source, ...ranking, sourceIndex };
  }).sort((a, b) => {
    if (a.rank === null && b.rank === null) return endpointKey(a.url).localeCompare(endpointKey(b.url));
    if (a.rank === null) return 1;
    if (b.rank === null) return -1;
    return a.rank - b.rank;
  });

  let nextMainnetRank = 1;
  return merged.map((entry) =>
    entry.rank === null ? entry : { ...entry, rank: nextMainnetRank++ },
  );
}

const rankedMainnetRuntime: readonly RankedMainnetRuntime[] = /* @__PURE__ */ mergeRankedMainnet();

function buildMainnetRuntimeEndpoints(entries: readonly RankedMainnetRuntime[]): readonly EthereumEndpointConfig[] {
  return entries
    .filter((endpoint) => endpoint.eligible && endpoint.weight > 0)
    .map(({ url, weight, rps, burst, unsupportedMethods, capabilities }) => ({
      url, weight, rps, burst, unsupportedMethods, capabilities,
    }));
}

/** @internal Eligible mainnet runtime endpoint configs without provenance metadata. */
export const HYPEREVM_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildMainnetRuntimeEndpoints(rankedMainnetRuntime);

function buildMainnetRegistry(entries: readonly RankedMainnetRuntime[]): readonly HyperEvmPublicEndpoint[] {
  return entries.map(({ sourceIndex, ...rest }) => ({
    ...mainnetMetadata[sourceIndex]!,
    ...rest,
  }));
}

/** Mainnet endpoints ranked from the committed rolling probe history. */
export const HYPEREVM_MAINNET_REGISTRY: readonly HyperEvmPublicEndpoint[] =
  /* @__PURE__ */ buildMainnetRegistry(rankedMainnetRuntime);

type TestnetRuntimeSource = Pick<
  HyperEvmPublicEndpoint,
  "url" | "capabilities" | "rps" | "burst" | "unsupportedMethods"
>;

/** Broad-method testnet RPCs. Historical ranking currently covers mainnet only. */
function buildTestnetRuntimeSources(): readonly TestnetRuntimeSource[] {
  /** HyperEVM system-transaction methods rejected with -32601 on dRPC testnet (2026-12-03). */
  const drpcTestnetUnsupportedMethods: readonly string[] = [
    ...drpcUnsupportedMethods,
    "eth_getSystemTxsByBlockHash",
    "eth_getSystemTxsByBlockNumber",
  ];
  return [
    {
      url: HYPEREVM_TESTNET_RPC_URL,
      capabilities: HYPEREVM_OFFICIAL_CAPABILITIES,
      rps: 1.5,
      burst: 3,
    },
    {
      url: "https://hyperliquid-testnet.drpc.org",
      capabilities: {
        ...publicCapabilities,
        batch: true,
        maxBatchSize: DRPC_FREE_BATCH_SIZE,
        maxLogBlockRange: DRPC_FREE_LOG_BLOCK_RANGE,
      },
      rps: 1,
      burst: 2,
      unsupportedMethods: drpcTestnetUnsupportedMethods,
    },
  ];
}

const testnetMetadata: readonly MainnetMetadata[] = [
  {
    id: "hyperliquid-testnet",
    provider: "Hyperliquid",
    sourceUrls: [
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm",
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc",
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits",
    ],
    reviewedAt,
  },
  {
    id: "drpc-testnet",
    websocketUrl: "wss://hyperliquid-testnet.drpc.org",
    provider: "dRPC",
    sourceUrls: [
      "https://drpc.org/chainlist/hyperliquid-testnet-rpc",
      "https://drpc.org/docs/howitworks/ratelimiting",
    ],
    reviewedAt,
  },
];

function buildTestnetRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  return buildTestnetRuntimeSources().map(({ url, rps, burst, unsupportedMethods, capabilities }) => ({
    url, weight: 1, rps, burst, unsupportedMethods, capabilities,
  }));
}

/** @internal Testnet runtime endpoint configs without provenance metadata. */
export const HYPEREVM_TESTNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildTestnetRuntimeEndpoints();

function buildTestnetRegistry(): readonly HyperEvmPublicEndpoint[] {
  return buildTestnetRuntimeSources().map((source, index) => ({
    ...testnetMetadata[index]!,
    ...source,
    eligible: true,
    weight: 1,
    rank: null,
    stats: null,
  }));
}

/** Testnet retains neutral weights until it has its own rolling probe history. */
export const HYPEREVM_TESTNET_REGISTRY: readonly HyperEvmPublicEndpoint[] =
  /* @__PURE__ */ buildTestnetRegistry();

function defaultUrls(registry: readonly { readonly url: string }[]): readonly string[] {
  return registry.map(({ url }) => url);
}

function defaultWebsocketUrls(registry: readonly HyperEvmPublicEndpoint[]): readonly string[] {
  return registry
    .filter((endpoint) => endpoint.eligible && endpoint.weight > 0)
    .flatMap(({ websocketUrl }) => (websocketUrl ? [websocketUrl] : []));
}

/** Eligible mainnet URLs; the default transport also applies weights and budgets. */
export const HYPEREVM_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ defaultUrls(HYPEREVM_MAINNET_RUNTIME_ENDPOINTS);

/** Verified public mainnet WebSocket URLs for explicit opt-in subscription connections. */
export const HYPEREVM_MAINNET_WEBSOCKET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ defaultWebsocketUrls(HYPEREVM_MAINNET_REGISTRY);

/** Public testnet URL list; the default transport also applies registry budgets. */
export const HYPEREVM_TESTNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ defaultUrls(HYPEREVM_TESTNET_RUNTIME_ENDPOINTS);

/** Verified public testnet WebSocket URLs for explicit opt-in subscription connections. */
export const HYPEREVM_TESTNET_WEBSOCKET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ defaultWebsocketUrls(HYPEREVM_TESTNET_REGISTRY);
