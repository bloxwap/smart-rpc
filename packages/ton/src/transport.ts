import {
  credentialKey,
  objectIdentity,
  resolveMaxResponseBytes,
  resolvePublicUrl,
} from "@smart-rpc/core/http-util";
import { createCorePool } from "@smart-rpc/core/pool";
import type { RpcProviders } from "@smart-rpc/core/providers";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import { compileTonRequestScope } from "@smart-rpc/core/scope-ton";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { tonCaller, type FetchLike } from "./client.js";
import {
  compileSafeTonMethod,
  isHeadSensitiveTonMethod,
  isTonAlreadyKnown,
  isTonRateLimit,
  isTonRebroadcast,
  parseTonInitHash,
  parseTonSeqno,
  tonCachePolicy,
} from "./methods.js";
import {
  defaultTonChainIds,
  defaultTonEndpoints,
  defaultTonInitHash,
  type TonEndpointConfig,
  type TonNetwork,
} from "./registry.js";

/** TON masterchain produces blocks roughly every 5 seconds. */
export const TON_BLOCK_TIME_MS = 5_000;

export interface TonOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  /** TON network whose defaults and zero-state init hash are used. Default: `"mainnet"`. */
  readonly network?: TonNetwork | undefined;
  /** Expected zero-state `init.root_hash` from `getMasterchainInfo`. Default: from `network`. */
  readonly initHash?: string | undefined;
  /** CAIP-2 IDs this transport serves. Default: `[ton:mainnet, ton:-239]` or `[ton:testnet, ton:-3]`. */
  readonly chainIds?: readonly string[] | undefined;
  /** Explicit endpoints replace the verified public defaults. */
  readonly endpoints?: readonly (string | TonEndpointConfig)[] | undefined;
  /** Multi-chain keyed providers from `createProviders()`. Prepended ahead of defaults. */
  readonly providers?: RpcProviders | undefined;
  /** Restrict which request categories or exact methods this transport serves. */
  readonly scope?: RequestScope | undefined;
  readonly fetchFn?: FetchLike | undefined;
  /** Maximum HTTP response body size in bytes before aborting and failing over. Default: 16 MiB. */
  readonly maxResponseBytes?: number | undefined;
  readonly nonSafeMethods?: readonly string[] | undefined;
  readonly safeMethods?: readonly string[] | undefined;
  readonly blockTimeMs?: number | undefined;
}

/** TON HTTP API v2 JSON-RPC transport for `createSmartRpc({ transports })`. */
export function ton(options: TonOptions = {}): RpcPool {
  const network = options.network ?? "mainnet";
  const expectedInitHash = options.initHash ?? defaultTonInitHash(network);
  const chainIds = options.chainIds ?? defaultTonChainIds(network);
  const baseEndpoints = options.endpoints ?? defaultTonEndpoints(network);
  const endpoints = mergeTonProviders(chainIds, baseEndpoints, options.providers);
  const {
    network: _network,
    initHash: _initHash,
    chainIds: _chainIds,
    endpoints: _endpoints,
    providers: _providers,
    scope,
    fetchFn,
    maxResponseBytes,
    nonSafeMethods,
    safeMethods,
    blockTimeMs,
    ...poolOptions
  } = options;
  void _network;
  void _initHash;
  void _chainIds;
  void _endpoints;
  void _providers;

  const resolvedMaxResponseBytes = resolveMaxResponseBytes(maxResponseBytes, "ton() maxResponseBytes");
  const identityMethod = options.verifyIdentity !== false ? "getMasterchainInfo" : undefined;
  const poolScope = compileTonRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeTonMethod(nonSafeMethods, safeMethods);
  const resolvedBlockTimeMs = blockTimeMs ?? TON_BLOCK_TIME_MS;

  const endpointConfigs: TonEndpointConfig[] = endpoints.map((input) =>
    typeof input === "string" ? { url: input } : input,
  );
  const endpointShareMetadata = endpointConfigs.map((config) => ({
    scope: config.scope ?? null,
    unsupportedMethods: [...(config.unsupportedMethods ?? [])].sort(),
  }));

  return createCorePool({
    ...poolOptions,
    endpoints: endpointConfigs.map((config) => {
      const unsupported = new Set(config.unsupportedMethods ?? []);
      const endpointScope = compileTonRequestScope(config.scope, identityMethod);
      const effectivePublicUrl = resolvePublicUrl(config.url, config.publicUrl);
      const secretUrl = effectivePublicUrl !== config.url ? config.url : undefined;
      return {
        id: config.label,
        url: effectivePublicUrl,
        weight: config.weight,
        weighting: config.weighting,
        tier: config.tier,
        transport: config.transport,
        rps: config.rps,
        burst: config.burst,
        credentials: credentialKey(config.headers, secretUrl),
        providerGroup: config.providerGroup,
        providerBudget: config.providerBudget,
        crossChainBudget: config.crossChainBudget,
        call: tonCaller({
          url: config.url,
          publicUrl: effectivePublicUrl,
          fetchFn,
          maxResponseBytes: resolvedMaxResponseBytes,
          headers: config.headers,
        }),
        supports: (method: string): boolean =>
          !unsupported.has(method) && (!poolScope || poolScope(method)) && (!endpointScope || endpointScope(method)),
      };
    }),
    policy: {
      chainIds,
      probeMethod: "getMasterchainInfo",
      probeParams: {},
      parseHead: parseTonSeqno,
      identityMethod: "getMasterchainInfo",
      identityParams: {},
      expectedIdentity: expectedInitHash,
      parseIdentity: parseTonInitHash,
      isSafeMethod,
      isRebroadcastMethod: isTonRebroadcast,
      isAlreadyKnown: isTonAlreadyKnown,
      isRateLimited: isTonRateLimit,
      isHeadSensitive: isHeadSensitiveTonMethod,
      cachePolicy: tonCachePolicy(),
      pin: false,
      blockTimeMs: resolvedBlockTimeMs,
      shareId: JSON.stringify({
        network,
        expectedInitHash,
        nonSafeMethods: nonSafeMethods ?? [],
        safeMethods: safeMethods ?? [],
        blockTimeMs: resolvedBlockTimeMs,
        fetch: objectIdentity(fetchFn),
        maxResponseBytes: resolvedMaxResponseBytes,
        scope: scope ?? null,
        endpoints: endpointShareMetadata,
      }),
    },
  });
}

function mergeTonProviders(
  chainIds: readonly string[],
  baseEndpoints: readonly (string | TonEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | TonEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const seen = new Set<string>();
  const resolved = chainIds.flatMap((id) => providers.endpointsFor(id)).filter((entry) => {
    const key = `${entry.provider}:${entry.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (resolved.length === 0) return baseEndpoints;
  const keyed: TonEndpointConfig[] = resolved.map((entry) => ({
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
    scope: entry.scope,
  }));
  return providers.includePublicDefaults ? [...keyed, ...baseEndpoints] : keyed;
}
