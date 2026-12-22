import {
  credentialKey,
  objectIdentity,
  resolveMaxResponseBytes,
  resolvePublicUrl,
} from "@smart-rpc/core/http-util";
import { createCorePool } from "@smart-rpc/core/pool";
import type { RpcProviders } from "@smart-rpc/core/providers";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import { compileXrplRequestScope } from "@smart-rpc/core/scope-xrpl";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { xrplCaller, type FetchLike } from "./client.js";
import {
  compileSafeXrplMethod,
  isHeadSensitiveXrplMethod,
  isXrplAlreadyKnown,
  isXrplRateLimit,
  isXrplRebroadcast,
  parseXrplLedgerIndex,
  parseXrplNetworkId,
  xrplCachePolicy,
} from "./methods.js";
import {
  defaultXrplChainIds,
  defaultXrplEndpoints,
  defaultXrplNetworkId,
  type XrplEndpointConfig,
  type XrplNetwork,
} from "./registry.js";

/** XRPL closes validated ledgers every ~3.5–4 seconds. */
export const XRPL_LEDGER_TIME_MS = 4_000;

export interface XrplOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  /** XRPL network whose defaults and network_id are used. Default: `"mainnet"`. */
  readonly network?: XrplNetwork | undefined;
  /** Expected rippled `network_id` (`0` mainnet, `1` testnet). Default: from `network`. */
  readonly networkId?: number | undefined;
  /** CAIP-2 IDs this transport serves. Default: `[xrpl:0, xrpl:mainnet]` or `[xrpl:1, xrpl:testnet]`. */
  readonly chainIds?: readonly string[] | undefined;
  /** Explicit endpoints replace the verified public defaults. */
  readonly endpoints?: readonly (string | XrplEndpointConfig)[] | undefined;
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

/** XRPL JSON-RPC transport for `createSmartRpc({ transports })`. */
export function xrpl(options: XrplOptions = {}): RpcPool {
  const network = options.network ?? "mainnet";
  const expectedNetworkId = options.networkId ?? defaultXrplNetworkId(network);
  const chainIds = options.chainIds ?? defaultXrplChainIds(network);
  const baseEndpoints = options.endpoints ?? defaultXrplEndpoints(network);
  const endpoints = mergeXrplProviders(chainIds, baseEndpoints, options.providers);
  const {
    network: _network,
    networkId: _networkId,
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
  void _networkId;
  void _chainIds;
  void _endpoints;
  void _providers;

  const resolvedMaxResponseBytes = resolveMaxResponseBytes(maxResponseBytes, "xrpl() maxResponseBytes");
  const identityMethod = options.verifyIdentity !== false ? "server_info" : undefined;
  const poolScope = compileXrplRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeXrplMethod(nonSafeMethods, safeMethods);
  const resolvedBlockTimeMs = blockTimeMs ?? XRPL_LEDGER_TIME_MS;

  const endpointConfigs: XrplEndpointConfig[] = endpoints.map((input) =>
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
      const endpointScope = compileXrplRequestScope(config.scope, identityMethod);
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
        call: xrplCaller({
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
      probeMethod: "ledger_closed",
      probeParams: [{}],
      parseHead: parseXrplLedgerIndex,
      identityMethod: "server_info",
      identityParams: [{}],
      expectedIdentity: expectedNetworkId,
      parseIdentity: parseXrplNetworkId,
      isSafeMethod,
      isRebroadcastMethod: isXrplRebroadcast,
      isAlreadyKnown: isXrplAlreadyKnown,
      isRateLimited: isXrplRateLimit,
      isHeadSensitive: isHeadSensitiveXrplMethod,
      cachePolicy: xrplCachePolicy(),
      pin: false,
      blockTimeMs: resolvedBlockTimeMs,
      shareId: JSON.stringify({
        network,
        expectedNetworkId,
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

function mergeXrplProviders(
  chainIds: readonly string[],
  baseEndpoints: readonly (string | XrplEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | XrplEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const seen = new Set<string>();
  const resolved = chainIds.flatMap((id) => providers.endpointsFor(id)).filter((entry) => {
    const key = `${entry.provider}:${entry.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (resolved.length === 0) return baseEndpoints;
  const keyed: XrplEndpointConfig[] = resolved.map((entry) => ({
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
