/**
 * Solana JSON-RPC transport.
 *
 * The pool is `@smart-rpc/core` (HyperEVM scoring, breaker, retries, and cache bounds).
 * Probes are `getSlot`. A `getGenesisHash` mismatch quarantines the endpoint.
 * @module
 */

import { createCorePool } from "@smart-rpc/core/pool";
import type { RpcProviders } from "@smart-rpc/core/providers";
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
import {
  defaultChainIds,
  defaultEndpoints,
  defaultGenesisHash,
  type SolanaCluster,
  type SolanaEndpointConfig,
} from "./registry.js";

export interface SolanaOptions extends Omit<PoolOptions, "endpoints" | "policy"> {
  /** Cluster whose default endpoints and genesis hash are used. Default: `"mainnet"`. */
  cluster?: SolanaCluster | undefined;
  /** CAIP-2 ids. Default: `solana:mainnet` (or devnet/testnet) plus the genesis-hash form. */
  chainIds?: readonly string[] | undefined;
  /** Complete endpoint override. Omit to use the cluster's source-backed public registry and budgets. */
  endpoints?: readonly (string | SolanaEndpointConfig)[] | undefined;
  /** Multi-chain keyed providers from `createProviders()`. Prepended ahead of defaults in descending weight order. */
  providers?: RpcProviders | undefined;
  /** Restrict which request categories or exact methods this transport will serve. */
  scope?: RequestScope | undefined;
  /** Expected `getGenesisHash`. Default: the cluster's genesis hash. */
  genesisHash?: string | undefined;
  /** Commitment sent with `getSlot` probes. Default: `"processed"`, matching smart-solana. */
  commitment?: "processed" | "confirmed" | "finalized" | undefined;
  fetchFn?: FetchLike | undefined;
  /** Extra methods that must not be raced or retried. */
  nonSafeMethods?: readonly string[] | undefined;
  /**
   * Extra reads that are safe to race and retry. Names that send, sign, submit, or airdrop are ignored.
   * Unknown methods are not safe unless listed here.
   */
  safeMethods?: readonly string[] | undefined;
  /**
   * Typical milliseconds per slot. Sets the default `headLag.maxLag` to about one second of slots and the slot-rate
   * ceiling. Default: 220 (measured 2026-11-08: 215-245ms per slot on mainnet, devnet and testnet), so `maxLag` 5.
   */
  slotTimeMs?: number | undefined;
}

/** Slot time on every cluster, from `getRecentPerformanceSamples` on 2026-11-08 (215-216ms mainnet and testnet). */
const SOLANA_SLOT_TIME_MS = 220;

/** Solana transport for `createSmartRpc({ transports })`. */
export function solana(options: SolanaOptions = {}): RpcPool {
  const cluster = options.cluster ?? "mainnet";
  const genesis = options.genesisHash ?? defaultGenesisHash(cluster);
  const chainIds = options.chainIds ?? defaultChainIds(cluster);
  assertSolanaChainIds(cluster, chainIds, genesis, options.endpoints !== undefined, options.genesisHash !== undefined);
  const baseEndpoints = options.endpoints ?? defaultEndpoints(cluster);
  const endpoints = mergeSolanaProviders(cluster, baseEndpoints, options.providers);
  const {
    cluster: _cluster,
    chainIds: _chainIds,
    endpoints: _endpoints,
    providers: _providers,
    scope,
    genesisHash: _genesisHash,
    commitment,
    fetchFn,
    nonSafeMethods,
    safeMethods,
    slotTimeMs,
    ...poolOptions
  } = options;
  void _chainIds;
  void _genesisHash;
  void _cluster;
  void _endpoints;
  void _providers;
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
        credentials: solanaCredentialKey(config.headers, config.publicUrl !== undefined ? config.url : undefined),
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
      expectedIdentity: genesis,
      parseIdentity: (result: unknown): string | null =>
        typeof result === "string" && result.length > 0 ? result : null,
      isSafeMethod,
      shareId: JSON.stringify({
        cluster,
        commitment: commitment ?? "processed",
        genesis,
        nonSafeMethods: nonSafeMethods ?? [],
        safeMethods: safeMethods ?? [],
        slotTimeMs: slotTimeMs ?? SOLANA_SLOT_TIME_MS,
        fetch: functionId(fetchFn),
        scope: scope ?? null,
      }),
      isRebroadcastMethod: isSolanaRebroadcast,
      isHeadSensitive: isHeadSensitiveSolanaMethod,
      isRateLimited: isSolanaRateLimit,
      cachePolicy: solanaCachePolicy(),
      pin: false,
      blockTimeMs: slotTimeMs ?? SOLANA_SLOT_TIME_MS,
    },
  });
}

function mergeSolanaProviders(
  cluster: SolanaCluster,
  baseEndpoints: readonly (string | SolanaEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | SolanaEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const keyed: SolanaEndpointConfig[] = providers.endpointsFor(`solana:${cluster}`).map((entry) => ({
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
  if (keyed.length === 0) return baseEndpoints;
  return providers.includePublicDefaults ? [...keyed, ...baseEndpoints] : keyed;
}

function solanaCredentialKey(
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

function assertSolanaChainIds(
  cluster: SolanaCluster,
  chainIds: readonly string[],
  genesis: string,
  endpointsExplicit: boolean,
  genesisExplicit: boolean,
): void {
  const alias = `solana:${cluster}`;
  const genesisId = `solana:${genesis}`;
  const expected = new Set([alias, genesisId]);
  const actual = new Set(chainIds);
  const matches = actual.size === expected.size && [...expected].every((id) => actual.has(id));
  if (matches) return;
  const explicit = endpointsExplicit && genesisExplicit && chainIds.includes(genesisId) &&
    chainIds.every((id) => id.startsWith("solana:") && id.length > "solana:".length);
  if (explicit) return;
  throw new Error(
    `solana() chainIds must be ${alias} and ${genesisId} unless endpoints and genesisHash are both set and the genesis id is included. Got ${chainIds.join(", ")}.`,
  );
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
