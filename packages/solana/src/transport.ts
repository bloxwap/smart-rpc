/**
 * Solana JSON-RPC transport.
 *
 * The pool is `@smart-rpc/core` (HyperEVM scoring, breaker, retries, and cache bounds).
 * Probes are `getSlot`. A `getGenesisHash` mismatch quarantines the endpoint.
 * @module
 */

import type { RpcProviders } from "@smart-rpc/core/providers";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import type { FetchLike } from "./client.js";
import {
  defaultChainIds,
  defaultEndpoints,
  defaultGenesisHash,
  type SolanaCluster,
  type SolanaEndpointConfig,
} from "./registry.js";
import { svmTransport } from "./svm.js";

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
  /** Maximum HTTP response body size in bytes before aborting and failing over. Default: 16 MiB. */
  maxResponseBytes?: number | undefined;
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
    genesisHash: _genesisHash,
    slotTimeMs,
    ...rest
  } = options;
  void _cluster;
  void _chainIds;
  void _endpoints;
  void _providers;
  void _genesisHash;
  return svmTransport({
    ...rest,
    clusterKey: cluster,
    genesisHash: genesis,
    chainIds,
    endpoints,
    slotTimeMs: slotTimeMs ?? SOLANA_SLOT_TIME_MS,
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
