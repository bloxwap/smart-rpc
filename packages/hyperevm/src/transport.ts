/**
 * HyperEVM transport.
 *
 * A factory around {@link ethereum} with HyperEVM defaults: chain `eip155:999` and
 * `eip155:998`, source-backed public endpoint registries, HyperCore precompile pin-skip, and
 * the official RPC's 1.5 rps / burst 3 budget from smart-hyperevm at 092b8f9.
 * Probes request `eth_getBlockByNumber("latest", false)` and drop cached state when a block hash
 * or its parent changes. Numbered results stay fresh; only a `finalized` tag is kept without an age check.
 * Official URLs match after host case and a trailing slash are normalized.
 * @module
 */

import { UnknownChainError } from "@smart-rpc/core/errors";
import { evmCachePolicy } from "@smart-rpc/core/evm-cache";
import type { RpcEvent } from "@smart-rpc/core/events";
import { isPrecompileCall } from "@smart-rpc/core/pin";
import type { RpcPriority } from "@smart-rpc/core/priority";
import { createSmartRpc } from "@smart-rpc/core/router";
import type {
  ObservedHead,
  RpcPool,
  RpcRequest,
  SmartRpcTransport,
  WarmupOptions,
} from "@smart-rpc/core/types";
import {
  evmTransport,
  type EthereumEndpoint,
  type EthereumOptions,
} from "@smart-rpc/ethereum/evm";

import {
  HYPEREVM_MAINNET_REGISTRY,
  HYPEREVM_OFFICIAL_CAPABILITIES,
  HYPEREVM_RPC_URL,
  HYPEREVM_SAFE_METHODS,
  HYPEREVM_TESTNET_REGISTRY,
  HYPEREVM_TESTNET_RPC_URL,
} from "./registry.js";
import { endpointKey } from "./registry/policy.js";

/** One policy object so repeated acquires of the same sharing key compare equal. */
const HYPEREVM_CACHE_POLICY = evmCachePolicy({ immutable: true, isTimedCall: isPrecompileCall });

export { HYPEREVM_RPC_URL, HYPEREVM_SAFE_METHODS, HYPEREVM_TESTNET_RPC_URL } from "./registry.js";

/** Native gas balances use HYPE with 18 decimals on both networks. */
export const HYPEREVM_NATIVE_CURRENCY = { name: "HYPE", symbol: "HYPE", decimals: 18 } as const;

/**
 * Small blocks every second (measured 2026-11-08: 1,000 mainnet blocks in 983s). Large blocks are slower but do
 * not set the head rate. Lag tolerance is one block.
 */
const HYPEREVM_BLOCK_TIME_MS = 1_000;

/** HyperCore precompiles read sub-second spot/perp state; bound their timed cache TTL to 500ms by default. */
const HYPEREVM_TIMED_MAX_AGE_MS = 500;

/** HyperEVM mainnet chain id. */
export const HYPEREVM_CHAIN_ID = 999;

/** HyperEVM testnet chain id. */
export const HYPEREVM_TESTNET_CHAIN_ID = 998;

/** CAIP-2 id for HyperEVM mainnet. */
export const HYPEREVM_MAINNET_CAIP = "eip155:999";

/** CAIP-2 id for HyperEVM testnet. */
export const HYPEREVM_TESTNET_CAIP = "eip155:998";

export interface HyperEvmOptions
  extends Omit<EthereumOptions, "chainId" | "chainIds" | "endpoints" | "skipPrecompiles" | "cachePolicy"> {
  /** Use curated order before latency samples. Default: "ordered" for public defaults, "weighted" for explicit endpoints. */
  coldStart?: EthereumOptions["coldStart"];
  /**
   * Registry weights describe probe history, not live latency, so they act as priors that fade as the pool
   * measures each endpoint. Default: "prior". Pass "fixed" to keep explicit weights for the life of the pool.
   */
  weighting?: EthereumOptions["weighting"];
  /**
   * One HyperEVM chain. Omit to serve both `eip155:999` and `eip155:998`.
   */
  chainId?: 999 | 998 | undefined;
  /** Replace public defaults for the selected chain, or mainnet when both chains are served. */
  endpoints?: readonly EthereumEndpoint[] | undefined;
  /** Replace public testnet defaults for `eip155:998` when both chains are served. */
  testnetEndpoints?: readonly EthereumEndpoint[] | undefined;
  /** Skip HyperCore read precompiles when pinning `eth_call`. Default: true. */
  skipPrecompiles?: boolean | undefined;
}

/** Dual-network transport. Batch items name their network; each pool shares its operation budget. */
export interface HyperEvmTransport extends SmartRpcTransport {
  requestBatch(requests: readonly RpcRequest[]): Promise<PromiseSettledResult<unknown>[]>;
  /** Pre-verify chain identity in parallel across unverified endpoints before the first call. */
  warmup(options?: WarmupOptions): Promise<void>;
  /**
   * Feed an externally observed head (e.g. from a WebSocket `newHeads` subscription) into head tracking
   * and reorg detection. The dual-network transport requires `chainId` (`"eip155:999"` or `"eip155:998"`) and
   * routes the head to exactly that network's pool; a missing `chainId` throws instead of broadcasting one
   * network's head into the other's head tracking. (Typed optional only so the transport stays assignable to
   * `SmartRpcTransport`.)
   */
  observeHead(head: ObservedHead & { chainId?: string | undefined }): void;
  /** Current dynamic routing priority across both HyperEVM networks. */
  priority(): RpcPriority;
  /** Dynamically change routing priority across both HyperEVM networks (`"low"`, `"normal"`, or `"high"`). */
  setPriority(priority: RpcPriority): void;
}

/** A selected HyperEVM network also exposes batch requests and pool statistics. */
export function hyperevm(options: HyperEvmOptions & { chainId: 999 | 998 }): RpcPool;
/** HyperEVM transport for `createSmartRpc({ transports })`. */
export function hyperevm(options?: HyperEvmOptions): HyperEvmTransport;
export function hyperevm(options: HyperEvmOptions = {}): HyperEvmTransport {
  const chains: readonly (999 | 998)[] = options.chainId === undefined ? [999, 998] : [options.chainId];
  const pools = chains.map((chainId) =>
    evmTransport({
      ...shared(options),
      chainId,
      chainIds: [`eip155:${chainId}`],
      endpoints: endpointsFor(options, chainId),
      coldStart: options.coldStart ?? (
        configuredEndpoints(options, chainId) === undefined && !options.providers?.supports(`eip155:${chainId}`)
          ? "ordered"
          : "weighted"
      ),
      weighting: options.weighting ?? "prior",
      skipPrecompiles: options.skipPrecompiles ?? true,
      blockHashProbe: true,
      cache: hyperEvmCache(options.cache),
      cachePolicy: HYPEREVM_CACHE_POLICY,
      safeMethods: [...HYPEREVM_SAFE_METHODS, ...(options.safeMethods ?? [])],
      blockTimeMs: options.blockTimeMs ?? HYPEREVM_BLOCK_TIME_MS,
    }),
  );
  const first = pools[0];
  /* v8 ignore next -- @preserve chains always has at least one id */
  if (!first) throw new Error("hyperevm() requires a chain.");
  if (pools.length === 1) return first;
  return combine(pools);
}

function shared(options: HyperEvmOptions): Omit<EthereumOptions, "chainId" | "chainIds" | "endpoints" | "skipPrecompiles"> {
  const { chainId: _chain, endpoints: _endpoints, testnetEndpoints: _testnet, skipPrecompiles: _skip, ...rest } = options;
  void _chain;
  void _endpoints;
  void _testnet;
  void _skip;
  return rest;
}

function hyperEvmCache(cache: EthereumOptions["cache"]): EthereumOptions["cache"] {
  if (cache === false) return false;
  if (typeof cache !== "object" || cache === null) return { timedMaxAgeMs: HYPEREVM_TIMED_MAX_AGE_MS };
  // An explicit `timedMaxAgeMs: undefined` must not erase the default, and timed entries never outlive maxAgeMs.
  return {
    ...cache,
    timedMaxAgeMs: cache.timedMaxAgeMs ?? Math.min(HYPEREVM_TIMED_MAX_AGE_MS, cache.maxAgeMs ?? HYPEREVM_TIMED_MAX_AGE_MS),
  };
}

function configuredEndpoints(options: HyperEvmOptions, chainId: 999 | 998): readonly EthereumEndpoint[] | undefined {
  return chainId === 998 && options.chainId === undefined
    ? options.testnetEndpoints
    : options.endpoints;
}

function endpointsFor(options: HyperEvmOptions, chainId: 999 | 998): readonly EthereumEndpoint[] {
  const configured = configuredEndpoints(options, chainId);
  if (configured !== undefined) return configured.map((endpoint) => tagOfficial(endpoint));
  const registry = chainId === 999 ? HYPEREVM_MAINNET_REGISTRY : HYPEREVM_TESTNET_REGISTRY;
  return registry
    .filter((endpoint) => endpoint.eligible && endpoint.weight > 0)
    .map(({ url, weight, rps, burst, unsupportedMethods, capabilities }) => ({
      url, weight, rps, burst, unsupportedMethods, capabilities,
    }));
}

/** Keep documented official restrictions and the reference budget for both networks. */
function tagOfficial(endpoint: EthereumEndpoint): EthereumEndpoint {
  const config = typeof endpoint === "string" ? { url: endpoint } : endpoint;
  const key = endpointKey(config.url);
  if (key !== endpointKey(HYPEREVM_RPC_URL) && key !== endpointKey(HYPEREVM_TESTNET_RPC_URL)) return endpoint;
  return {
    ...config,
    ...(config.rps === undefined && config.burst === undefined ? { rps: 1.5, burst: 3 } : {}),
    capabilities: { ...HYPEREVM_OFFICIAL_CAPABILITIES, ...config.capabilities },
  };
}

function combine(transports: readonly RpcPool[]): HyperEvmTransport {
  const router = createSmartRpc({ transports });
  return {
    chainIds: router.chainIds,
    request(request) {
      return router.request({ ...request, chainId: request.chainId ?? "" });
    },
    requestBatch(requests): Promise<PromiseSettledResult<unknown>[]> {
      return router.requestBatch(requests.map((request) => ({ ...request, chainId: request.chainId ?? "" })));
    },
    probe(): Promise<void> {
      return Promise.all(transports.map((transport) => /* v8 ignore next -- @preserve ethereum() pools always implement probe */ transport.probe?.() ?? Promise.resolve())).then(() => undefined);
    },
    warmup(options?: WarmupOptions): Promise<void> {
      return Promise.all(transports.map((transport) => transport.warmup(options))).then(() => undefined);
    },
    observeHead(head: ObservedHead & { chainId?: string | undefined }): void {
      const chainId = typeof head === "object" && head !== null ? head.chainId : undefined;
      if (!chainId) {
        throw new Error(
          `hyperevm() observeHead() requires chainId (${transports.flatMap((transport) => transport.chainIds).join(" or ")}) on the dual-network transport.`,
        );
      }
      const target = transports.find((transport) => transport.chainIds.includes(chainId));
      if (!target) throw new UnknownChainError(chainId);
      target.observeHead(head);
    },
    close(): void {
      for (const transport of transports) transport.close?.();
    },
    priority: (): RpcPriority => router.priority(),
    setPriority(priority: RpcPriority): void {
      router.setPriority(priority);
    },
    snapshot(method, priority) {
      return transports.flatMap((transport) => /* v8 ignore next -- @preserve ethereum() pools always implement snapshot */ transport.snapshot?.(method, priority) ?? []);
    },
    onEvent(listener: (event: RpcEvent) => void): () => void {
      const stops = transports.flatMap((transport) => {
        const stop = transport.onEvent?.(listener);
        return stop ? [stop] : /* v8 ignore next -- @preserve ethereum() pools always implement onEvent */ [];
      });
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
