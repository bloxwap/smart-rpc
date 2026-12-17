import type { RpcPool, RpcProviders } from "@smart-rpc/core";
import type { SolanaEndpointConfig, SolanaOptions } from "@smart-rpc/solana";
import { svmTransport } from "@smart-rpc/solana/svm";

import {
  defaultEclipseChainIds,
  defaultEclipseEndpoints,
  defaultEclipseGenesisHash,
  type EclipseNetwork,
} from "./registry.js";

/** Measured 2026-12-17: 353ms mainnet, 351ms testnet via getRecentPerformanceSamples. */
export const ECLIPSE_SLOT_TIME_MS = 350;

export interface EclipseOptions extends Omit<SolanaOptions, "cluster"> {
  /** Eclipse network whose default endpoints and genesis hash are used. Default: `"mainnet"`. */
  readonly network?: EclipseNetwork | undefined;
}

/** Eclipse SVM transport; composes the shared SVM runtime without pulling Solana's public registries. */
export function eclipse(options: EclipseOptions = {}): RpcPool {
  const network = options.network ?? "mainnet";
  const genesisHash = options.genesisHash ?? defaultEclipseGenesisHash(network);
  const chainIds = options.chainIds ?? defaultEclipseChainIds(network);
  const baseEndpoints = options.endpoints ?? defaultEclipseEndpoints(network);
  const endpoints = mergeEclipseProviders(chainIds, baseEndpoints, options.providers);
  const {
    network: _network,
    providers: _providers,
    genesisHash: _genesisHash,
    chainIds: _chainIds,
    endpoints: _endpoints,
    slotTimeMs,
    ...rest
  } = options;
  void _network;
  void _providers;
  void _genesisHash;
  void _chainIds;
  void _endpoints;
  return svmTransport({
    ...rest,
    clusterKey: `eclipse:${network}`,
    genesisHash,
    chainIds,
    endpoints,
    slotTimeMs: slotTimeMs ?? ECLIPSE_SLOT_TIME_MS,
  });
}

function mergeEclipseProviders(
  chainIds: readonly string[],
  baseEndpoints: readonly (string | SolanaEndpointConfig)[],
  providers: RpcProviders | undefined,
): readonly (string | SolanaEndpointConfig)[] {
  if (!providers) return baseEndpoints;
  const seen = new Set<string>();
  const resolved = chainIds.flatMap((id) => providers.endpointsFor(id)).filter((entry) => {
    const key = `${entry.provider}:${entry.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (resolved.length === 0) return baseEndpoints;
  const keyed: SolanaEndpointConfig[] = resolved.map((entry) => ({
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
