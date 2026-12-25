/**
 * Tron hybrid JSON-RPC and FullNode/SolidityNode HTTP transport.
 *
 * One `@smart-rpc/core` pool serves both Tron's native HTTP API (`/wallet/*`, `/walletsolidity/*`)
 * for full reads and transaction broadcasts and its EVM-compatible `/jsonrpc` (`eth_*`) interface.
 * Chain identity is verified against `eth_chainId` (or block 0 `blockID` on HTTP-only FullNodes),
 * and head lag tracks Tron's 3-second block cadence.
 * @module
 */

import {
  credentialKey,
  objectIdentity,
  resolveMaxResponseBytes,
  resolvePublicUrl,
} from "@smart-rpc/core/http-util";
import { createCorePool } from "@smart-rpc/core/pool";
import type { RpcProviders } from "@smart-rpc/core/providers";
import { parseQuantity } from "@smart-rpc/core/quantity";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import { compileTronRequestScope } from "@smart-rpc/core/scope-tron";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { tronCaller, type FetchLike } from "./client.js";
import {
  compileSafeTronMethod,
  isHeadSensitiveTronMethod,
  isMalformedTronHttpMethod,
  isTronAlreadyKnown,
  isTronHttpMethod,
  isTronRateLimit,
  isTronRebroadcast,
  isTronRestriction,
  normalizeTronMethod,
  parseTronHead,
  shouldTronFailover,
  tronCachePolicy,
  tronHeadFromResult,
  tronRebroadcastResult,
} from "./methods.js";
import {
  defaultChainId,
  defaultChainIds,
  defaultRuntimeEndpoints,
  type TronEndpointConfig,
  type TronNetwork,
} from "./registry.js";

/** Tron DPoS produces one block every 3 seconds across Mainnet, Shasta, and Nile. */
export const TRON_BLOCK_TIME_MS = 3_000;

export interface TronOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  /** Tron network whose defaults and chain id are used. Default: `"mainnet"`. */
  readonly network?: TronNetwork | undefined;
  /** Expected numeric chain id (last 4 bytes of genesis block hash). Default: from `network`. */
  readonly chainId?: number | undefined;
  /** CAIP-2 ids this transport serves. Default: `[tron:0x..., tron:<network>, tron:<decimal>]`. */
  readonly chainIds?: readonly string[] | undefined;
  /** Explicit endpoints replace the verified public defaults. */
  readonly endpoints?: readonly (string | TronEndpointConfig)[] | undefined;
  /** Multi-chain keyed providers from `createProviders()`. Prepended ahead of defaults in descending weight order. */
  readonly providers?: RpcProviders | undefined;
  /** Restrict which request categories or exact methods this transport will serve. */
  readonly scope?: RequestScope | undefined;
  /** Custom `fetch` implementation. */
  readonly fetchFn?: FetchLike | undefined;
  /** Maximum HTTP response body size in bytes before aborting and failing over. Default: 16 MiB. */
  readonly maxResponseBytes?: number | undefined;
  /** Extra methods that must not be raced, coalesced, or retried. */
  readonly nonSafeMethods?: readonly string[] | undefined;
  /** Extra read methods safe to race and retry. Mutating/broadcast methods are ignored. */
  readonly safeMethods?: readonly string[] | undefined;
  /** Typical milliseconds between blocks. Default: 3000. */
  readonly blockTimeMs?: number | undefined;
}

/** Tron transport for `createSmartRpc({ transports })` or standalone use. */
export function tron(options: TronOptions = {}): RpcPool {
  const network = options.network ?? "mainnet";
  const expectedChainId = options.chainId ?? defaultChainId(network);
  if (!Number.isSafeInteger(expectedChainId) || expectedChainId <= 0) {
    throw new Error(`tron() chainId must be a positive integer, got ${String(expectedChainId)}.`);
  }
  const chainIds = options.chainIds ?? defaultChainIds(network);
  assertTronChainIds(network, chainIds, expectedChainId, options.endpoints !== undefined, options.chainId !== undefined);
  const baseEndpoints = options.endpoints ?? defaultRuntimeEndpoints(network);
  const endpoints = mergeTronProviders(network, expectedChainId, baseEndpoints, options.providers);
  const {
    network: _network,
    chainId: _chainId,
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
  void _chainId;
  void _chainIds;
  void _endpoints;
  void _providers;

  const resolvedMaxResponseBytes = resolveMaxResponseBytes(maxResponseBytes, "tron() maxResponseBytes");
  const identityMethod = options.verifyIdentity !== false ? "eth_chainId" : undefined;
  const poolScope = compileTronRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeTronMethod(nonSafeMethods, safeMethods);
  const resolvedBlockTimeMs = blockTimeMs ?? TRON_BLOCK_TIME_MS;

  const endpointConfigs: TronEndpointConfig[] = endpoints.map((input) => {
    const config: TronEndpointConfig = typeof input === "string" ? { url: input } : input;
    if (config.url.trim() === "") throw new Error("tron() endpoint url must not be empty.");
    return config;
  });
  const endpointShareMetadata = endpointConfigs.map((config) => ({
    scope: config.scope ?? null,
    unsupportedMethods: (config.unsupportedMethods ?? []).map(normalizeTronMethod).sort(),
    capabilities: {
      httpApi: config.capabilities?.httpApi !== false,
      jsonRpc: config.capabilities?.jsonRpc !== false,
    },
    jsonRpcUrl: config.jsonRpcUrl ?? null,
  }));

  return createCorePool({
    ...poolOptions,
    endpoints: endpointConfigs.map((config) => {
      const httpApi = config.capabilities?.httpApi !== false;
      const jsonRpc = config.capabilities?.jsonRpc !== false;
      const unsupported = new Set((config.unsupportedMethods ?? []).map(normalizeTronMethod));
      const endpointScope = compileTronRequestScope(config.scope, identityMethod);
      const effectivePublicUrl = resolvePublicUrl(config.url, config.publicUrl);
      const secretUrl = effectivePublicUrl !== config.url ? config.url : undefined;
      const allows = (method: string): boolean => {
        if (isMalformedTronHttpMethod(method)) return false;
        const normalized = normalizeTronMethod(method);
        if (unsupported.has(normalized)) return false;
        if (isTronHttpMethod(method)) {
          if (!httpApi) return false;
        } else if (!jsonRpc && method !== "eth_chainId" && method !== "eth_blockNumber") {
          return false;
        }
        return (!poolScope || poolScope(method)) && (!endpointScope || endpointScope(method));
      };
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
        call: tronCaller({
          url: config.url,
          jsonRpcUrl: config.jsonRpcUrl,
          publicUrl: effectivePublicUrl,
          fetchFn,
          maxResponseBytes: resolvedMaxResponseBytes,
          headers: config.headers,
          jsonRpcSupported: jsonRpc,
        }),
        supports: allows,
      };
    }),
    policy: {
      chainIds,
      probeMethod: "eth_blockNumber",
      probeParams: [],
      parseHead: parseTronHead,
      headFromResult: tronHeadFromResult,
      identityMethod: "eth_chainId",
      identityParams: [],
      expectedIdentity: expectedChainId,
      parseIdentity: parseQuantity,
      isSafeMethod,
      isRebroadcastMethod: isTronRebroadcast,
      isAlreadyKnown: isTronAlreadyKnown,
      rebroadcastResult: tronRebroadcastResult,
      shouldFailover: shouldTronFailover,
      isRateLimited: isTronRateLimit,
      isRestriction: isTronRestriction,
      isHeadSensitive: isHeadSensitiveTronMethod,
      cachePolicy: tronCachePolicy(),
      pin: false,
      blockTimeMs: resolvedBlockTimeMs,
      shareId: JSON.stringify({
        network,
        expectedChainId,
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

function mergeTronProviders(
  network: TronNetwork,
  expectedChainId: number,
  baseEndpoints: readonly (string | TronEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | TronEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const aliasId = `tron:${network}`;
  const hexId = `tron:0x${expectedChainId.toString(16)}`;
  const seen = new Set<string>();
  const resolved = [
    ...providers.endpointsFor(aliasId),
    ...providers.endpointsFor(hexId),
  ].filter((entry) => {
    const key = `${entry.provider}:${entry.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (resolved.length === 0) return baseEndpoints;
  const keyed: TronEndpointConfig[] = resolved.map((entry) => ({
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
    capabilities: {
      httpApi: entry.provider !== "drpc",
      jsonRpc: true,
      batch: entry.capabilities?.batch,
      maxBatchSize: entry.capabilities?.maxBatchSize,
    },
    scope: entry.scope,
  }));
  return providers.includePublicDefaults ? [...keyed, ...baseEndpoints] : keyed;
}

function assertTronChainIds(
  network: TronNetwork,
  chainIds: readonly string[],
  expectedChainId: number,
  customEndpoints: boolean,
  customChainId: boolean,
): void {
  if (chainIds.length === 0) throw new Error("tron() requires at least one CAIP-2 chainId.");
  const expected = new Set(defaultChainIds(network));
  const custom = customEndpoints || customChainId;
  for (const chainId of chainIds) {
    if (!chainId.startsWith("tron:") || chainId === "tron:") {
      throw new Error(`tron() chainId must use the tron: namespace, got ${chainId}.`);
    }
    if (!custom && !expected.has(chainId)) {
      throw new Error(`tron() chainId ${chainId} does not match network ${network} (0x${expectedChainId.toString(16)}).`);
    }
  }
}
