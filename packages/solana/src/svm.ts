/**
 * Shared SVM JSON-RPC pool factory without any cluster's default registry.
 * Imported by `@smart-rpc/solana` and sibling SVM chains (such as `@smart-rpc/eclipse`)
 * so bundlers never pull Solana's default endpoints into another SVM chain's subpath.
 * @module
 */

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
    nonSafeMethods,
    safeMethods,
    slotTimeMs,
    ...poolOptions
  } = options;
  const identityMethod = options.verifyIdentity !== false ? "getGenesisHash" : undefined;
  const poolScope = compileSolanaRequestScope(scope, identityMethod);
  const isSafeMethod = compileSafeSolanaMethod(nonSafeMethods, safeMethods);
  return createCorePool({
    ...poolOptions,
    endpoints: endpoints.map((input) => {
      const config = typeof input === "string" ? { url: input } : input;
      const unsupported = new Set(config.unsupportedMethods ?? []);
      const endpointScope = compileSolanaRequestScope(config.scope, identityMethod);
      return {
        id: config.label,
        url: config.publicUrl ?? config.url,
        weight: config.weight,
        weighting: config.weighting,
        tier: config.tier,
        transport: config.transport,
        rps: config.rps,
        burst: config.burst,
        credentials: svmCredentialKey(config.headers, config.publicUrl !== undefined ? config.url : undefined),
        providerGroup: config.providerGroup,
        providerBudget: config.providerBudget,
        crossChainBudget: config.crossChainBudget,
        call: jsonRpcCaller(config.url, fetchFn, config.headers, config.publicUrl),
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
        fetch: functionId(fetchFn),
        scope: scope ?? null,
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

function svmCredentialKey(
  headers: Readonly<Record<string, string>> | undefined,
  secretUrl?: string | undefined,
): string | undefined {
  const entries = headers
    ? Object.entries(headers)
        .map(([name, value]) => [name.toLowerCase(), value] as const)
        .sort(([left], [right]) => left.localeCompare(right))
    : [];
  if (entries.length === 0 && secretUrl === undefined) return undefined;
  return secretUrl === undefined ? JSON.stringify(entries) : JSON.stringify([entries, secretUrl]);
}

const functionIds = new WeakMap<object, number>();
let nextFunctionId = 1;

function functionId(value: object | undefined): string {
  if (!value) return "";
  let id = functionIds.get(value);
  if (id === undefined) {
    id = nextFunctionId;
    nextFunctionId += 1;
    functionIds.set(value, id);
  }
  return String(id);
}
