/**
 * Shared SVM JSON-RPC pool factory without any cluster's default registry.
 * Imported by `@smart-rpc/solana` and sibling SVM chains (such as `@smart-rpc/eclipse`)
 * so bundlers never pull Solana's default endpoints into another SVM chain's subpath.
 * @module
 */

import {
  credentialKey,
  objectIdentity,
  resolveMaxResponseBytes,
  resolvePublicUrl,
} from "@smart-rpc/core/http-util";
import { createCorePool } from "@smart-rpc/core/pool";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import { compileSolanaRequestScope } from "@smart-rpc/core/scope-solana";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { jsonRpcCaller, type FetchLike } from "./client.js";
import {
  compileSafeSolanaMethod,
  isHeadSensitiveSolanaMethod,
  isSolanaRateLimit,
  isSolanaRebroadcast,
  parseSlot,
  solanaCachePolicy,
} from "./methods.js";
import type { SolanaEndpointConfig } from "./registry.js";

export interface SvmTransportOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  readonly clusterKey: string;
  readonly genesisHash: string;
  readonly chainIds: readonly string[];
  readonly endpoints: readonly (string | SolanaEndpointConfig)[];
  readonly scope?: RequestScope | undefined;
  readonly commitment?: "processed" | "confirmed" | "finalized" | undefined;
  readonly fetchFn?: FetchLike | undefined;
  /** Maximum HTTP response body size in bytes before aborting and failing over. Default: 16 MiB. */
  readonly maxResponseBytes?: number | undefined;
  readonly nonSafeMethods?: readonly string[] | undefined;
  readonly safeMethods?: readonly string[] | undefined;
  readonly slotTimeMs: number;
}

/** Shared SVM transport backed by `@smart-rpc/core`. */
export function svmTransport(options: SvmTransportOptions): RpcPool {
  const {
    clusterKey,
    genesisHash,
    chainIds,
    endpoints,
    scope,
    commitment,
    fetchFn,
    maxResponseBytes,
    nonSafeMethods,
    safeMethods,
    slotTimeMs,
    ...poolOptions
  } = options;
  const resolvedMaxResponseBytes = resolveMaxResponseBytes(maxResponseBytes, "solana() maxResponseBytes");
  const identityMethod = options.verifyIdentity !== false ? "getGenesisHash" : undefined;
  const poolScope = compileSolanaRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeSolanaMethod(nonSafeMethods, safeMethods);
  const endpointConfigs = endpoints.map((input) => (typeof input === "string" ? { url: input } : input));
  const endpointShareMetadata = endpointConfigs.map((config) => ({
    scope: config.scope ?? null,
    unsupportedMethods: config.unsupportedMethods ? [...config.unsupportedMethods].sort() : [],
  }));
  return createCorePool({
    ...poolOptions,
    endpoints: endpointConfigs.map((config) => {
      const unsupported = new Set(config.unsupportedMethods ?? []);
      const endpointScope = compileSolanaRequestScope(config.scope, identityMethod);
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
        call: jsonRpcCaller(config.url, fetchFn, config.headers, effectivePublicUrl, resolvedMaxResponseBytes),
        supports: (method: string): boolean =>
          !unsupported.has(method) && (!poolScope || poolScope(method)) && (!endpointScope || endpointScope(method)),
      };
    }),
    policy: {
      chainIds,
      probeMethod: "getSlot",
      probeParams: [{ commitment: commitment ?? "processed" }],
      parseHead: parseSlot,
      identityMethod: "getGenesisHash",
      identityParams: [],
      expectedIdentity: genesisHash,
      parseIdentity: (result: unknown): string | null =>
        typeof result === "string" && result.length > 0 ? result : null,
      isSafeMethod,
      shareId: JSON.stringify({
        cluster: clusterKey,
        commitment: commitment ?? "processed",
        genesis: genesisHash,
        nonSafeMethods: nonSafeMethods ?? [],
        safeMethods: safeMethods ?? [],
        slotTimeMs,
        fetch: objectIdentity(fetchFn),
        maxResponseBytes: resolvedMaxResponseBytes,
        scope: scope ?? null,
        endpoints: endpointShareMetadata,
      }),
      isRebroadcastMethod: isSolanaRebroadcast,
      isHeadSensitive: isHeadSensitiveSolanaMethod,
      isRateLimited: isSolanaRateLimit,
      cachePolicy: solanaCachePolicy(),
      pin: false,
      blockTimeMs: slotTimeMs,
    },
  });
}
