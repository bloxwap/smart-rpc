import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MONAD_RPC_URL = "https://rpc.monad.xyz";

/** Documentation, not a promise of available quota or provider uptime. */
export interface MonadRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  readonly websocketUrl?: string;
  readonly documentedLimits: {
    readonly requests: number;
    readonly windowMs: number;
    readonly batchSize: number;
    readonly batchesPerSecond?: number;
  };
}

const networkSource = "https://docs.monad.xyz/developer-essentials/network-information";
const limitsSource = "https://docs.monad.xyz/reference/json-rpc/overview";
const chainlistSource = "https://chainlist.org/chain/143";
const sentioSource = "https://docs.sentio.xyz/docs/supported-network";
const tenderlySource = "https://docs.tenderly.co/node-rpc/rpc-reference";
const reviewedAt = "2026-12-08";

/** @internal Runtime-only Monad defaults without documentation provenance metadata. */
export const MONAD_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    label: "monad-sentio", url: "https://monad-mainnet.rpc.sentio.xyz",
    rps: 20, burst: 20, providerGroup: "monad-sentio", providerBudget: { rps: 20, burst: 20 },
    capabilities: { archive: false, pinning: false, debug: false, batch: true, maxBatchSize: 5, maxLogBlockRange: 1_000, subscriptions: false },
  },
  {
    label: "monad-ankr", url: "https://rpc3.monad.xyz",
    rps: 20, burst: 20, providerGroup: "monad-ankr", providerBudget: { rps: 20, burst: 20 },
    capabilities: { archive: false, pinning: false, debug: false, batch: true, maxBatchSize: 10, maxLogBlockRange: 1_000, subscriptions: false },
  },
  {
    label: "monad-tenderly", url: "https://monad.gateway.tenderly.co",
    rps: 20, burst: 20, providerGroup: "monad-tenderly", providerBudget: { rps: 20, burst: 20 },
    capabilities: { archive: false, pinning: false, debug: false, batch: true, maxBatchSize: 10, maxLogBlockRange: 1_000, subscriptions: false },
  },
  {
    label: "monad-goldsky", url: "https://rpc2.monad.xyz",
    rps: 20, burst: 20, providerGroup: "monad-goldsky", providerBudget: { rps: 20, burst: 20 },
    capabilities: { archive: true, pinning: true, batch: true, maxBatchSize: 10, subscriptions: false },
  },
  {
    label: "monad-mf", url: MONAD_RPC_URL,
    rps: 2, burst: 3, providerGroup: "monad-foundation", providerBudget: { rps: 2, burst: 3 },
    capabilities: { archive: true, pinning: true, batch: true, maxBatchSize: 100, maxLogBlockRange: 100, subscriptions: false },
  },
];

const MONAD_MAINNET_METADATA = [
  {
    id: "monad-sentio",
    provider: "Sentio",
    sourceUrls: [chainlistSource, sentioSource], reviewedAt,
    documentedLimits: { requests: 300, windowMs: 10_000, batchSize: 5 },
  },
  {
    id: "monad-ankr",
    provider: "Ankr", websocketUrl: "wss://rpc3.monad.xyz",
    sourceUrls: [networkSource, chainlistSource, limitsSource], reviewedAt,
    documentedLimits: { requests: 300, windowMs: 10_000, batchSize: 10 },
  },
  {
    id: "monad-tenderly",
    provider: "Tenderly", websocketUrl: "wss://monad.gateway.tenderly.co",
    sourceUrls: [tenderlySource, chainlistSource], reviewedAt,
    documentedLimits: { requests: 300, windowMs: 10_000, batchSize: 10 },
  },
  {
    id: "monad-goldsky",
    provider: "Goldsky Edge", sourceUrls: [networkSource, chainlistSource], reviewedAt,
    documentedLimits: { requests: 300, windowMs: 10_000, batchSize: 10 },
  },
  {
    id: "monad-mf",
    provider: "Monad Foundation", websocketUrl: "wss://rpc.monad.xyz",
    sourceUrls: [networkSource, chainlistSource, limitsSource], reviewedAt,
    documentedLimits: { requests: 20, windowMs: 1_000, batchSize: 100, batchesPerSecond: 5 },
  },
] as const;

const buildRegistry = (): readonly MonadRpcEndpoint[] =>
  MONAD_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...MONAD_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * HTTP defaults. WebSocket addresses are recorded verbatim, never inferred.
 * Client budgets deliberately leave headroom for shared-IP traffic. MF aliases
 * share a 2 rps / burst 3 bucket, bounding even singleton batches to 5 per second.
 * Pruned endpoints (`archive: false`) keep `pinning: false` so latest-state reads
 * are not rewritten to numeric blocks rejected by capability filtering.
 */
export const MONAD_MAINNET_REGISTRY: readonly MonadRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

/** URLs only; use the registry to retain request budgets and capabilities. */
export const MONAD_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(MONAD_MAINNET_RUNTIME_ENDPOINTS);
