import type { EthereumEndpointCapabilities, EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const ARC_RPC_URL = "https://rpc.mainnet.arc.io";
export const ARC_RPC_SOURCE = "https://docs.arc.io/arc/references/connect-to-arc";

const chainlistSource = "https://chainlist.org/chain/5042";
const publicNodeSource = "https://arc.publicnode.com/";
const drpcRateLimitSource = "https://drpc.org/docs/howitworks/ratelimiting";
const finalitySource = "https://docs.arc.io/arc/concepts/deterministic-finality";

export interface ArcPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented address only; never synthesized from the HTTP URL or enabled automatically. */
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

/**
 * Arc finality is deterministic, and every keyless endpoint answered `safe` and
 * `finalized` for blocks and state in live probes (2026-11-08).
 */
const blockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

function buildRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  const baseCapabilities = {
    blockTags,
    debug: false, trace: false, subscriptions: false, pinning: false, batch: false,
  } satisfies EthereumEndpointCapabilities;
  return [
    {
      url: "https://rpc.drpc.mainnet.arc.io",
      unsupportedMethods: [...filterMethods],
      // The free tier answered 101-block eth_getLogs ranges and rejected 128-block ranges
      // with code 35. The gate avoids a wasted request; failover would cover it anyway.
      capabilities: { ...baseCapabilities, archive: true, maxLogBlockRange: 100 },
    },
    {
      // Returns the same error codes and messages as the QuickNode URL, so treat the
      // two as one backend when reasoning about provider independence.
      url: ARC_RPC_URL,
      // -32601 "method not supported" for filters and eth_getProof (terminal for callers).
      unsupportedMethods: [...filterMethods, "eth_getProof"],
      capabilities: { ...baseCapabilities, archive: true },
    },
    {
      url: "https://rpc.quicknode.mainnet.arc.io",
      unsupportedMethods: [...filterMethods, "eth_getProof"],
      capabilities: { ...baseCapabilities, archive: true },
    },
    {
      url: "https://arc-rpc.publicnode.com",
      // Logs older than about 10k blocks, and all numeric-block state, return terminal
      // -32602 "Archive requests require a personal token"; address-less filters are refused.
      unsupportedMethods: ["eth_getLogs"],
      capabilities: { ...baseCapabilities, archive: false },
    },
    {
      url: "https://rpc.blockdaemon.mainnet.arc.io",
      // State older than roughly 1M blocks is pruned.
      capabilities: { ...baseCapabilities, archive: false },
    },
  ];
}

/** @internal Runtime-only Arc defaults without documentation provenance metadata. */
export const ARC_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildRuntimeEndpoints();

const defaultSources = [ARC_RPC_SOURCE, chainlistSource] as const;

const ARC_MAINNET_METADATA = [
  {
    id: "arc-drpc",
    provider: "dRPC",
    sourceUrls: [ARC_RPC_SOURCE, chainlistSource, drpcRateLimitSource],
    reviewedAt: "2026-12-08",
  },
  {
    id: "arc-primary",
    provider: "Arc",
    sourceUrls: [ARC_RPC_SOURCE, chainlistSource, finalitySource],
    reviewedAt: "2026-12-08",
  },
  {
    id: "arc-quicknode",
    provider: "QuickNode",
    webSocketUrl: "wss://rpc.quicknode.mainnet.arc.io",
    sourceUrls: defaultSources,
    reviewedAt: "2026-12-08",
  },
  {
    id: "arc-publicnode",
    provider: "PublicNode",
    sourceUrls: [chainlistSource, publicNodeSource],
    reviewedAt: "2026-12-08",
  },
  {
    id: "arc-blockdaemon",
    provider: "Blockdaemon",
    webSocketUrl: "wss://rpc.blockdaemon.mainnet.arc.io/websocket",
    sourceUrls: defaultSources,
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly ArcPublicRpcEndpoint[] =>
  ARC_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...ARC_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Capabilities reflect live probes (2026-11-08). `archive` is true only where
 * `eth_getBalance` at block 1 succeeded. Batching, pinning, debug, trace and
 * subscriptions stay off: no provider documents a batch ceiling for these URLs.
 * There is no documented universal rate ceiling, so no numeric budget is set.
 */
export const ARC_MAINNET_REGISTRY: readonly ArcPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const ARC_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(ARC_MAINNET_RUNTIME_ENDPOINTS);
