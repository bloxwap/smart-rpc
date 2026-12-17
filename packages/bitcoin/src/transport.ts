import { createCorePool } from "@smart-rpc/core/pool";
import type { RpcProviders } from "@smart-rpc/core/providers";
import { compileBitcoinRequestScope } from "@smart-rpc/core/scope-bitcoin";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { bitcoinCaller, type FetchLike } from "./client.js";
import {
  bitcoinCachePolicy,
  compileSafeBitcoinMethod,
  isBitcoinAlreadyKnown,
  isBitcoinRateLimit,
  isBitcoinRebroadcast,
  isEsploraMethod,
  isHeadSensitiveBitcoinMethod,
  parseBitcoinHead,
} from "./methods.js";
import {
  defaultBitcoinChainIds,
  defaultBitcoinEndpoints,
  defaultBitcoinGenesisHash,
  type BitcoinEndpointConfig,
  type BitcoinNetwork,
} from "./registry.js";

/** Bitcoin targets 10-minute blocks; head lag defaults to one block. */
export const BITCOIN_BLOCK_TIME_MS = 600_000;

export interface BitcoinOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  /** Bitcoin network whose defaults and genesis hash are used. Default: `"mainnet"`. */
  readonly network?: BitcoinNetwork | undefined;
  /** Expected block-0 genesis hash (64 lowercase hex chars). Default: from `network`. */
  readonly genesisHash?: string | undefined;
  /** CAIP-2 IDs this transport serves. Default: `[bip122:..., bitcoin:<network>]`. */
  readonly chainIds?: readonly string[] | undefined;
  /** Explicit endpoints replace the verified public defaults. */
  readonly endpoints?: readonly (string | BitcoinEndpointConfig)[] | undefined;
  /** Multi-chain keyed providers from `createProviders()`. Prepended ahead of defaults. */
  readonly providers?: RpcProviders | undefined;
  /** Restrict which request categories or exact methods this transport serves. */
  readonly scope?: RequestScope | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly nonSafeMethods?: readonly string[] | undefined;
  readonly safeMethods?: readonly string[] | undefined;
  readonly blockTimeMs?: number | undefined;
}

/** Bitcoin hybrid JSON-RPC and Esplora REST transport for `createSmartRpc({ transports })`. */
export function bitcoin(options: BitcoinOptions = {}): RpcPool {
  const network = options.network ?? "mainnet";
  const expectedGenesis = (options.genesisHash ?? defaultBitcoinGenesisHash(network)).toLowerCase();
  const chainIds = options.chainIds ?? defaultBitcoinChainIds(network);
  const baseEndpoints = options.endpoints ?? defaultBitcoinEndpoints(network);
  const endpoints = mergeBitcoinProviders(chainIds, baseEndpoints, options.providers);
  const {
    network: _network,
    genesisHash: _genesisHash,
    chainIds: _chainIds,
    endpoints: _endpoints,
    providers: _providers,
    scope,
    fetchFn,
    nonSafeMethods,
    safeMethods,
    blockTimeMs,
    ...poolOptions
  } = options;
  void _network;
  void _genesisHash;
  void _chainIds;
  void _endpoints;
  void _providers;

  const identityMethod = options.verifyIdentity !== false ? "getblockhash" : undefined;
  const poolScope = compileBitcoinRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeBitcoinMethod(nonSafeMethods, safeMethods);
  const resolvedBlockTimeMs = blockTimeMs ?? BITCOIN_BLOCK_TIME_MS;

  return createCorePool({
    ...poolOptions,
    endpoints: endpoints.map((input) => {
      const config: BitcoinEndpointConfig = typeof input === "string" ? { url: input } : input;
      const jsonRpc = config.capabilities?.jsonRpc !== false;
      const esplora = config.capabilities?.esplora === true;
      const unsupported = new Set(config.unsupportedMethods ?? []);
      const endpointScope = compileBitcoinRequestScope(config.scope, identityMethod);
      return {
        id: config.label,
        url: config.publicUrl ?? config.url,
        weight: config.weight,
        weighting: config.weighting,
        tier: config.tier,
        transport: config.transport,
        rps: config.rps,
        burst: config.burst,
        providerGroup: config.providerGroup,
        providerBudget: config.providerBudget,
        crossChainBudget: config.crossChainBudget,
        call: bitcoinCaller({
          url: config.url,
          publicUrl: config.publicUrl,
          fetchFn,
          headers: config.headers,
          jsonRpcSupported: jsonRpc,
        }),
        supports: (method: string): boolean => {
          if (unsupported.has(method)) return false;
          if (isEsploraMethod(method)) {
            if (!esplora) return false;
          } else if (!jsonRpc && method !== "getblockhash" && method !== "getblockcount") {
            return false;
          }
          return (!poolScope || poolScope(method)) && (!endpointScope || endpointScope(method));
        },
      };
    }),
    policy: {
      chainIds,
      probeMethod: "getblockcount",
      probeParams: [],
      parseHead: parseBitcoinHead,
      identityMethod: "getblockhash",
      identityParams: [0],
      expectedIdentity: expectedGenesis,
      parseIdentity: (result: unknown): string | null =>
        typeof result === "string" && /^[0-9a-f]{64}$/i.test(result.trim()) ? result.trim().toLowerCase() : null,
      isSafeMethod,
      isRebroadcastMethod: isBitcoinRebroadcast,
      isAlreadyKnown: isBitcoinAlreadyKnown,
      isRateLimited: isBitcoinRateLimit,
      isHeadSensitive: isHeadSensitiveBitcoinMethod,
      cachePolicy: bitcoinCachePolicy(),
      pin: false,
      blockTimeMs: resolvedBlockTimeMs,
    },
  });
}

function mergeBitcoinProviders(
  chainIds: readonly string[],
  baseEndpoints: readonly (string | BitcoinEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | BitcoinEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const seen = new Set<string>();
  const resolved = chainIds.flatMap((id) => providers.endpointsFor(id)).filter((entry) => {
    const key = `${entry.provider}:${entry.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (resolved.length === 0) return baseEndpoints;
  const keyed: BitcoinEndpointConfig[] = resolved.map((entry) => ({
    url: entry.url,
    publicUrl: entry.publicUrl,
    label: entry.id,
    weight: entry.weight,
    weighting: entry.weighting,
    tier: entry.tier,
    transport: entry.transport,
    rps: entry.rps,
    burst: entry.burst,
    headers: entry.headers,
    providerGroup: entry.providerGroup,
    providerBudget: entry.providerBudget,
    crossChainBudget: entry.crossChainBudget,
    unsupportedMethods: entry.unsupportedMethods,
    capabilities: { jsonRpc: true, esplora: false, batch: entry.capabilities?.batch },
    scope: entry.scope,
  }));
  return providers.includePublicDefaults ? [...keyed, ...baseEndpoints] : keyed;
}
