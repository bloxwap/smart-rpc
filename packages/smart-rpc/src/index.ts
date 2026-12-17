/**
 * Package root. Re-exports the core only.
 * Chain transports are subpaths (`@bloxwap/smart-rpc/ethereum`, `/hyperevm`, `/solana`).
 * This file must not import a transport, so a bundler includes a chain only when the app imports that subpath.
 *
 * Imports each core module directly so tsup/esbuild splits root-only modules (`providers`, `router`, `share`)
 * cleanly away from the shared pool runtime imported by chain transports.
 */
export type { BudgetConfig, BudgetOptions } from "@smart-rpc/core/budget";
export {
  DEFAULT_CACHE_HOT_MIN_READS,
  DEFAULT_CACHE_MAX_REFRESHES_PER_TICK,
  type CacheOptions,
  type CacheStats,
} from "@smart-rpc/core/cache";
export { createPool } from "@smart-rpc/core/create-pool";
export {
  AllEndpointsFailedError,
  BudgetExhaustedError,
  ChainMismatchError,
  EndpointCapabilityError,
  OperationBudgetExceededError,
  TimeoutError,
  TransportClosedError,
  UnknownChainError,
} from "@smart-rpc/core/errors";
export type { EndpointSnapshot, RpcEvent } from "@smart-rpc/core/events";
export { DEFAULT_IDENTITY_REFRESH_MS } from "@smart-rpc/core/pool";
export {
  DEFAULT_PRIORITY_MULTIPLIERS,
  inferEndpointTransport,
  priorityMultiplier,
  resolvePriorityMultipliers,
  validateEndpointTier,
  validateEndpointTransport,
  validatePriority,
  type EndpointTier,
  type EndpointTransport,
  type PriorityMultipliers,
  type PriorityWeightMultipliers,
  type ResolvedPriorityMultipliers,
  type RpcPriority,
} from "@smart-rpc/core/priority";
export {
  BUILTIN_PROVIDERS,
  DEFAULT_KEYED_WEIGHT,
  DEFAULT_KEYED_WEIGHTING,
  createProviders,
  type CustomProviderEndpoint,
  type ProviderDefinition,
  type ProviderEndpoint,
  type ProviderEndpointCapabilities,
  type ProviderKeyConfig,
  type ProviderKeyInput,
  type ProvidersOptions,
  type RpcProviders,
} from "@smart-rpc/core/providers";
export { createSmartRpc, type SmartRpc } from "@smart-rpc/core/router";
export {
  BITCOIN_CATEGORY_METHODS,
  EVM_CATEGORY_METHODS,
  SOLANA_CATEGORY_METHODS,
  TON_CATEGORY_METHODS,
  TRON_CATEGORY_METHODS,
  XRPL_CATEGORY_METHODS,
  categorizeRpcMethod,
  compileRequestScope,
  type BitcoinRequestCategory,
  type EvmRequestCategory,
  type RequestCategory,
  type RequestScope,
  type ScopeProtocol,
  type SolanaRequestCategory,
  type TonRequestCategory,
  type TronRequestCategory,
  type XrplRequestCategory,
} from "@smart-rpc/core/scope";
export { defaultScoreConfig } from "@smart-rpc/core/score";
export { createPoolScope } from "@smart-rpc/core/share";
export type {
  ChainPolicy,
  ObservedHead,
  PoolMode,
  PoolOptions,
  PoolShareScope,
  PoolSharingOptions,
  RpcPool,
  RpcRequest,
  SmartRpcTransport,
  WarmupOptions,
} from "@smart-rpc/core/types";
export {
  localStoragePersistence,
  type ScoreBook,
  type ScorePersistence,
  type ScoreSnapshot,
} from "@smart-rpc/core/warmstart";
