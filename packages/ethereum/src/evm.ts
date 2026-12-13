/**
 * Generic EVM JSON-RPC transport builder without the Ethereum mainnet default registry.
 *
 * Chain packages (`@smart-rpc/base`, `@smart-rpc/arbitrum`, etc.) import {@link evmTransport}
 * so their bundles do not pull in Ethereum mainnet's endpoint list, WebSocket pool, or `viem`.
 * @module
 */

import type { BudgetConfig } from "@smart-rpc/core/budget";
import { createPool } from "@smart-rpc/core/create-pool";
import { evmCachePolicy } from "@smart-rpc/core/evm-cache";
import {
  isAlreadyKnownError,
  isBlockNotHeldError,
  isIdempotentMethod,
  isRebroadcastMethod,
  NON_IDEMPOTENT_METHODS,
  shouldFailover,
} from "@smart-rpc/core/evm-methods";
import type { PinLatestOptions } from "@smart-rpc/core/pin";
import type { EndpointTier, EndpointTransport } from "@smart-rpc/core/priority";
import type { RpcProviders } from "@smart-rpc/core/providers";
import { blockNumberFromResult, parseQuantity } from "@smart-rpc/core/quantity";
import type { RequestScope } from "@smart-rpc/core/scope-common";
import { compileEvmRequestScope } from "@smart-rpc/core/scope-evm";
import type { PoolOptions, RpcPool } from "@smart-rpc/core/types";

import { supportsEvmRequest, validateCapabilities, type EthereumEndpointCapabilities } from "./capabilities.js";
import { isStrictHex, keccak256Hex } from "./keccak.js";
import { connectViem, type ViemConnectionOptions } from "./viem.js";

/**
 * 12s slots (measured 2026-11-08: 1,000 blocks in 12,036s, so few missed slots). Lag tolerance is one block, the
 * minimum, and the head-growth ceiling 0.104 blocks/s. Applied only to chain 1; other chain ids pass their own.
 */
const ETHEREUM_BLOCK_TIME_MS = 12_000;

// Explicit read extensions cannot turn transaction submission or wallet/admin calls into reads.
const WRITE_PREFIX = /^(?:eth_(?:send|sign|submit|new|uninstall|subscribe|unsubscribe)|personal_|wallet_|engine_|mev_|builder_|flashbots_)/;
const UNSAFE_EXTENSION = /send|sign|submit|subscribe|unsubscribe|^personal_|^wallet_|^engine_|^mev_|^builder_|^flashbots_/i;

/** A URL, or a URL plus label, weight, and budget. `wss:` URLs use viem `webSocket()`. */
export interface EthereumEndpointConfig {
  url: string;
  /** Redacted display URL for events, snapshots, and errors. Default: `url`. */
  publicUrl?: string | undefined;
  /** Public label. Default: the URL. */
  label?: string | undefined;
  weight?: number | undefined;
  /** Keep this endpoint's weight fixed or fade it as a prior. Overrides pool `weighting`. */
  weighting?: "fixed" | "prior" | undefined;
  /** Endpoint tier for dynamic priority weighting (`"free"` or `"keyed"`). Default: `"free"`. */
  tier?: EndpointTier | undefined;
  /** Wire transport kind for dynamic priority weighting (`"http"` or `"websocket"`). Default: inferred from `url`. */
  transport?: EndpointTransport | undefined;
  rps?: number | undefined;
  burst?: number | undefined;
  /** HTTP authentication or provider headers. Never included in public endpoint labels. */
  headers?: Readonly<Record<string, string>> | undefined;
  /** An exact allowlist. Identity checks must remain permitted. */
  supportedMethods?: readonly string[] | undefined;
  unsupportedMethods?: readonly string[] | undefined;
  capabilities?: EthereumEndpointCapabilities | undefined;
  /** Restrict which request categories or exact methods route to this endpoint. */
  scope?: RequestScope | undefined;
  /** URLs sharing one provider allowance use the same group and budget. */
  providerGroup?: string | undefined;
  providerBudget?: BudgetConfig | undefined;
  /** Share `providerBudget` across chains inside a `PoolShareScope`. */
  crossChainBudget?: boolean | undefined;
}

export type EthereumEndpoint = string | EthereumEndpointConfig;

export interface EthereumOptions
  extends Omit<PoolOptions, "endpoints" | "policy">,
    Pick<ViemConnectionOptions, "fetchFn"> {
  /**
   * HTTP JSON-RPC wire batching. Pass `"auto"` to enable `{ batchSize: min(maxBatchSize ?? 10, 10), wait: 2 }`
   * only on endpoints whose `capabilities.batch === true`.
   */
  batch?: ViemConnectionOptions["batch"] | "auto" | undefined;
  /** Numeric EIP-155 chain id endpoints must report. Default: 1. */
  chainId?: number | undefined;
  /** CAIP-2 ids this transport serves. Default: [`eip155:${chainId}`]. */
  chainIds?: readonly string[] | undefined;
  /** Explicit endpoints replace the defaults. Chain 1 defaults to `ETHEREUM_MAINNET_REGISTRY` with its budgets. */
  endpoints?: readonly EthereumEndpoint[] | undefined;
  /** Multi-chain keyed providers from `createProviders()`. Prepended ahead of defaults in descending weight order. */
  providers?: RpcProviders | undefined;
  /** Restrict which request categories or exact methods this transport will serve. */
  scope?: RequestScope | undefined;
  /**
   * Rewrite `"latest"` to one block every servable endpoint holds.
   * HyperCore precompile calls are left alone only when `skipPrecompiles` is true. Default: on.
   */
  pinLatest?: boolean | PinLatestOptions | undefined;
  /** Skip `eth_call` to HyperCore precompiles `0x…0800`–`0x…08ff`. Default: false. HyperEVM sets true. */
  skipPrecompiles?: boolean | undefined;
  /** Chain-specific cache planning. Default: reorg-safe EVM plans. */
  cachePolicy?: ReturnType<typeof evmCachePolicy> | undefined;
  /** Extra methods that must not be retried or raced. */
  nonIdempotentMethods?: readonly string[] | undefined;
  /** Explicit chain-specific read extensions safe to retry/race. Writes must never be included. */
  safeMethods?: readonly string[] | undefined;
  /** Chain-specific head growth bound used for peer outlier rejection. Default: from `blockTimeMs`, else 2. */
  maxUnitsPerSecond?: number | undefined;
  /**
   * Probe with `eth_getBlockByNumber("latest", false)` and invalidate cached state when a block hash is replaced
   * or the next block names a different parent. HyperEVM sets this. Default: false.
   */
  blockHashProbe?: boolean | undefined;
  /**
   * When `blockHashProbe` is enabled, limit `eth_getBlockByNumber("latest", false)` probes to the top N healthy
   * endpoints and probe remaining endpoints with `eth_blockNumber`.
   */
  blockHashProbeTop?: number | undefined;
  /**
   * Typical milliseconds between blocks. Sets the default `headLag.maxLag` to about one second of blocks (at least
   * one) and `maxUnitsPerSecond` to the production rate plus 25%. Chain packages set it from measured block times.
   * Default: 12000 on chain 1; unset elsewhere (`maxLag` 2, `maxUnitsPerSecond` 2).
   */
  blockTimeMs?: number | undefined;
  /**
   * Fail over `eth_sendRawTransaction` and `eth_sendRawTransactionSync` on endpoint errors.
   * Default: true.
   */
  rebroadcastRawTransactions?: boolean | undefined;
}

/** Build an EVM transport for any chain without pulling Ethereum mainnet's default registry into the bundle. */
export function evmTransport(options: EthereumOptions): RpcPool {
  return createEvmTransport(options);
}

/** Internal builder shared by `ethereum()` (with mainnet defaults) and `evmTransport()` (chain packages). */
export function createEvmTransport(
  options: EthereumOptions = {},
  defaultChain1Endpoints?: () => readonly EthereumEndpoint[],
): RpcPool {
  const chainId = options.chainId ?? 1;
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error(`ethereum() chainId must be a positive integer, got ${String(chainId)}.`);
  }
  const chainIds = options.chainIds ?? [`eip155:${chainId}`];
  const canonical = `eip155:${chainId}`;
  assertEthereumChainIds(chainId, chainIds, options.endpoints !== undefined || options.providers?.supports(canonical) === true);
  const baseEndpoints = options.endpoints ?? (
    chainId === 1 && defaultChain1Endpoints !== undefined
      ? defaultChain1Endpoints()
      : options.providers?.supports(canonical)
        ? []
        : missingDefaultEndpoints(chainId)
  );
  const endpoints = mergeProviderEndpoints(canonical, baseEndpoints, options.providers);
  const timeout = options.timeout ?? 10_000;
  const skipPrecompiles = options.skipPrecompiles ?? false;
  const {
    chainId: _chainId,
    chainIds: _chainIds,
    endpoints: _endpoints,
    providers: _providers,
    scope,
    pinLatest,
    skipPrecompiles: _skip,
    cachePolicy,
    nonIdempotentMethods,
    safeMethods,
    maxUnitsPerSecond,
    blockTimeMs,
    rebroadcastRawTransactions,
    blockHashProbe,
    blockHashProbeTop,
    batch,
    fetchFn,
    ...poolOptions
  } = options;
  const resolvedBlockTimeMs = blockTimeMs ?? (chainId === 1 ? ETHEREUM_BLOCK_TIME_MS : undefined);
  const identityMethod = options.verifyIdentity !== false ? "eth_chainId" : undefined;
  const poolScope = compileEvmRequestScope(scope, identityMethod);
  const nonIdempotentSet: ReadonlySet<string> = nonIdempotentMethods && nonIdempotentMethods.length > 0
    ? new Set([...NON_IDEMPOTENT_METHODS, ...nonIdempotentMethods])
    : DEFAULT_NON_IDEMPOTENT_SET;
  const extraSafeSet: ReadonlySet<string> | undefined = safeMethods && safeMethods.length > 0
    ? new Set(safeMethods.filter(acceptedSafeMethod))
    : undefined;
  const isSafeMethod = (method: string): boolean =>
    !nonIdempotentSet.has(method) &&
    (isIdempotentMethod(method) || extraSafeSet?.has(method) === true);
  void _chainId;
  void _chainIds;
  void _endpoints;
  void _providers;
  void _skip;
  return createPool({
    ...poolOptions,
    timeout,
    endpoints: endpoints.map((input, index) => {
      const config = endpointConfig(input);
      const caps = config.capabilities;
      validateCapabilities(caps);
      const wireBatch = endpointBatch(batch, caps);
      const connection = connectViem(config.url, {
        timeout,
        publicUrl: config.publicUrl,
        batch: wireBatch,
        fetchFn,
        headers: config.headers,
        expectedChainId: chainId,
        isBatchable: isSafeMethod,
      });
      const unsupported = new Set(config.unsupportedMethods ?? []);
      const supported = config.supportedMethods ? new Set(config.supportedMethods) : undefined;
      const endpointScope = compileEvmRequestScope(config.scope, identityMethod);
      const allows = (method: string): boolean =>
        method !== "eth_subscribe" && method !== "eth_unsubscribe" &&
        !unsupported.has(method) && (!supported || supported.has(method)) &&
        (!poolScope || poolScope(method)) && (!endpointScope || endpointScope(method));
      if (options.verifyIdentity !== false && !allows("eth_chainId")) {
        throw new Error("ethereum() endpoints must support eth_chainId verification. Use a separate submission connection for write-only sequencers.");
      }
      return {
        id: config.label ?? publicId(config.publicUrl ?? config.url, index),
        url: config.publicUrl ?? config.url,
        weight: config.weight,
        weighting: config.weighting,
        tier: config.tier,
        transport: config.transport ?? connection.kind,
        rps: config.rps,
        burst: config.burst,
        credentials: credentialKey(config.headers, config.publicUrl !== undefined ? config.url : undefined),
        providerGroup: config.providerGroup,
        providerBudget: config.providerBudget,
        crossChainBudget: config.crossChainBudget,
        pinning: caps?.pinning ?? caps?.archive !== false,
        batchProbe: connection.kind === "http" && !!wireBatch &&
          (wireBatch === true || wireBatch.batchSize !== 1) && isSafeMethod("eth_chainId"),
        call: connection.call,
        close: connection.close,
        retryAfter: connection.retryAfter,
        supports: allows,
        ...(caps !== undefined
          ? { supportsRequest: (request: { method: string; params?: unknown }): boolean => supportsEvmRequest(caps, request) }
          : {}),
      };
    }),
    policy: {
      chainIds,
      probeMethod: "eth_blockNumber",
      probeParams: [],
      parseHead: parseQuantity,
      headFromResult: blockNumberFromResult,
      identityMethod: "eth_chainId",
      identityParams: [],
      expectedIdentity: chainId,
      parseIdentity: parseQuantity,
      isSafeMethod,
      maxUnitsPerSecond,
      blockHashProbe,
      blockHashProbeTop,
      blockTimeMs: resolvedBlockTimeMs,
      shareId: ethereumShareId({
        safeMethods: safeMethods ?? [],
        nonIdempotentMethods: nonIdempotentMethods ?? [],
        rebroadcast: rebroadcastRawTransactions ?? true,
        skipPrecompiles,
        pinLatest: pinLatest ?? null,
        maxUnitsPerSecond: maxUnitsPerSecond ?? null,
        blockTimeMs: resolvedBlockTimeMs ?? null,
        fetchFn,
        batch: batch ?? null,
        blockHashProbe: blockHashProbe === true,
        cachePolicy,
        scope: scope ?? null,
      }),
      statefulMethods: {
        create: ["eth_newFilter", "eth_newBlockFilter", "eth_newPendingTransactionFilter", "eth_newFinalizedHeaderFilter"],
        use: ["eth_getFilterChanges", "eth_getFilterLogs"],
        release: ["eth_uninstallFilter"],
      },
      isRebroadcastMethod: (method: string): boolean =>
        (rebroadcastRawTransactions ?? true) && isRebroadcastMethod(method),
      shouldFailover,
      isBenignMiss: isBlockNotHeldError,
      isAlreadyKnown: isAlreadyKnownError,
      rebroadcastResult,
      cachePolicy: cachePolicy ?? evmCachePolicy(),
      pin: resolveEvmPin(pinLatest, skipPrecompiles),
    },
  });
}

function mergeProviderEndpoints(
  canonicalChainId: string,
  baseEndpoints: readonly EthereumEndpoint[],
  providers: RpcProviders | undefined,
): readonly EthereumEndpoint[] {
  if (!providers) return baseEndpoints;
  const keyed: EthereumEndpointConfig[] = providers.endpointsFor(canonicalChainId).map((entry) => ({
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
    capabilities: entry.capabilities,
    scope: entry.scope,
  }));
  if (keyed.length === 0) return baseEndpoints;
  return providers.includePublicDefaults ? [...keyed, ...baseEndpoints] : keyed;
}

function missingDefaultEndpoints(chainId: number): never {
  throw new Error(
    `ethereum() has no default endpoints for chain ${chainId}. Pass endpoints, or use a chain package that knows them.`,
  );
}

function endpointConfig(input: EthereumEndpoint): EthereumEndpointConfig {
  if (typeof input === "string") return endpointConfig({ url: input });
  if (input.url.trim() === "") throw new Error("ethereum() endpoint url must not be empty.");
  return input;
}

function endpointBatch(
  batch: EthereumOptions["batch"],
  capabilities: EthereumEndpointCapabilities | undefined,
): ViemConnectionOptions["batch"] {
  if (batch === "auto") {
    if (capabilities?.batch !== true) return undefined;
    return { batchSize: Math.min(capabilities.maxBatchSize ?? 10, 10), wait: 2 };
  }
  if (!batch || capabilities?.batch === false) return false;
  const config = typeof batch === "object" ? batch : {};
  const maximum = capabilities?.maxBatchSize;
  if (maximum === undefined) return batch;
  return { ...config, batchSize: Math.min(config.batchSize ?? maximum, maximum) };
}

function publicId(url: string, index: number): string {
  try {
    const parsed = new URL(url);
    if (parsed.username !== "" || parsed.password !== "" || parsed.search !== "") return parsed.origin;
    return url;
  } catch {
    /* v8 ignore next -- @preserve connectViem rejects an unparseable URL first */
    return `endpoint:${index}`;
  }
}

function resolveEvmPin(
  value: boolean | PinLatestOptions | undefined,
  skipPrecompiles: boolean,
): boolean | PinLatestOptions {
  if (value === false) return false;
  const options = typeof value === "object" ? value : {};
  return { ...options, skipPrecompiles: options.skipPrecompiles ?? skipPrecompiles };
}

function assertEthereumChainIds(chainId: number, chainIds: readonly string[], endpointsExplicit: boolean): void {
  if (chainIds.length === 0) throw new Error("ethereum() chainIds must include at least one CAIP-2 id.");
  const canonical = `eip155:${chainId}`;
  if (new Set(chainIds).size !== chainIds.length) throw new Error("ethereum() chainIds must be unique.");
  if (chainIds.length === 1 && chainIds[0] === canonical) return;
  if (!endpointsExplicit || !chainIds.includes(canonical)) {
    throw new Error(
      `ethereum() chainIds must be ${canonical}, the chain eth_chainId proves, unless endpoints are explicit and that id is included. Got ${chainIds.join(", ")}.`,
    );
  }
  for (const id of chainIds) {
    if (!/^[a-z0-9]{3,8}:[a-zA-Z0-9]{1,128}$/.test(id)) {
      throw new Error(`ethereum() chainIds entry "${id}" is not a CAIP-2 id.`);
    }
  }
}

const DEFAULT_NON_IDEMPOTENT_SET: ReadonlySet<string> = /* @__PURE__ */ new Set(NON_IDEMPOTENT_METHODS);

function acceptedSafeMethod(method: string): boolean {
  return !UNSAFE_EXTENSION.test(method) && !WRITE_PREFIX.test(method) && !DEFAULT_NON_IDEMPOTENT_SET.has(method);
}

function credentialKey(
  headers: Readonly<Record<string, string>> | undefined,
  secretUrl?: string | undefined,
): string | undefined {
  const entries = headers
    ? Object.entries(headers)
        .map(([name, value]) => [name.toLowerCase(), value] as const)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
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

function ethereumShareId(input: {
  safeMethods: readonly string[];
  nonIdempotentMethods: readonly string[];
  rebroadcast: boolean;
  skipPrecompiles: boolean;
  pinLatest: EthereumOptions["pinLatest"] | null;
  maxUnitsPerSecond: number | null;
  blockTimeMs: number | null;
  fetchFn: EthereumOptions["fetchFn"];
  batch: EthereumOptions["batch"] | null;
  blockHashProbe: boolean;
  cachePolicy: EthereumOptions["cachePolicy"];
  scope: RequestScope | null;
}): string {
  return JSON.stringify({
    safeMethods: input.safeMethods,
    nonIdempotentMethods: input.nonIdempotentMethods,
    rebroadcast: input.rebroadcast,
    skipPrecompiles: input.skipPrecompiles,
    pinLatest: input.pinLatest,
    maxUnitsPerSecond: input.maxUnitsPerSecond,
    blockTimeMs: input.blockTimeMs,
    fetch: functionId(input.fetchFn),
    batch: input.batch,
    blockHashProbe: input.blockHashProbe,
    cachePolicy: functionId(input.cachePolicy),
    scope: input.scope,
  });
}

/** `keccak256` of the signed bytes, which is the hash `eth_sendRawTransaction` returns. */
function rebroadcastResult(method: string, params: unknown): string | undefined {
  if (method !== "eth_sendRawTransaction" || !Array.isArray(params)) return undefined;
  const raw: unknown = params[0];
  if (typeof raw !== "string" || !isStrictHex(raw)) return undefined;
  return keccak256Hex(raw);
}
