/**
 * Request-type scoping for pools and keyed providers.
 *
 * Allows WebSocket-first apps and metered keyed providers to restrict HTTP RPC traffic
 * to only the request categories or exact methods that matter (for example `["state", "gas", "writes"]`
 * when a WebSocket already streams `newHeads` and `logs`).
 * @module
 */

/** High-level EVM JSON-RPC request categories. */
export type EvmRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "logs"
  | "filters"
  | "meta"
  | "debug"
  | "trace";

/** High-level Solana JSON-RPC request categories. */
export type SolanaRequestCategory =
  | "state"
  | "blocks"
  | "transactions"
  | "writes"
  | "meta";

/** High-level Tron request categories covering both native HTTP API (`/wallet/*`, `/walletsolidity/*`) and `/jsonrpc`. */
export type TronRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "logs"
  | "meta";

/** Union of EVM, Solana, and Tron request categories, safe to share across multi-chain providers. */
export type RequestCategory = EvmRequestCategory | SolanaRequestCategory | TronRequestCategory;

export interface RequestScopeConfig {
  /** Allow only methods in these categories (plus `allowMethods` when set). */
  readonly allow?: readonly RequestCategory[] | undefined;
  /** Block methods in these categories, overriding `allow`. */
  readonly deny?: readonly RequestCategory[] | undefined;
  /** Additional exact JSON-RPC methods to allow. */
  readonly allowMethods?: readonly string[] | undefined;
  /** Exact JSON-RPC methods to block (always wins over `allow` and `allowMethods`). */
  readonly denyMethods?: readonly string[] | undefined;
}

/**
 * Scope down which RPC methods a pool or provider may serve.
 * Pass a category list shorthand (allowlist) or a detailed allow/deny object.
 */
export type RequestScope = readonly RequestCategory[] | RequestScopeConfig;

/** EVM method memberships for each {@link EvmRequestCategory}. */
export const EVM_CATEGORY_METHODS: Readonly<Record<Exclude<EvmRequestCategory, "debug" | "trace">, readonly string[]>> = {
  state: [
    "eth_call",
    "eth_getBalance",
    "eth_getCode",
    "eth_getStorageAt",
    "eth_getTransactionCount",
    "eth_getProof",
    "eth_createAccessList",
  ],
  gas: [
    "eth_gasPrice",
    "eth_bigBlockGasPrice",
    "eth_maxPriorityFeePerGas",
    "eth_feeHistory",
    "eth_blobBaseFee",
    "eth_estimateGas",
    "eth_usingBigBlocks",
  ],
  writes: [
    "eth_sendRawTransaction",
    "eth_sendRawTransactionSync",
    "eth_sendTransaction",
    "eth_sign",
    "eth_signTransaction",
    "eth_signTypedData",
    "eth_signTypedData_v3",
    "eth_signTypedData_v4",
    "personal_sign",
    "personal_sendTransaction",
    "wallet_sendTransaction",
    "wallet_sendCalls",
  ],
  blocks: [
    "eth_blockNumber",
    "eth_getBlockByNumber",
    "eth_getBlockByHash",
    "eth_getBlockReceipts",
    "eth_getBlockTransactionCountByNumber",
    "eth_getBlockTransactionCountByHash",
    "eth_getUncleCountByBlockNumber",
    "eth_getUncleCountByBlockHash",
    "eth_getUncleByBlockNumberAndIndex",
    "eth_getUncleByBlockHashAndIndex",
    "eth_getSystemTxsByBlockNumber",
    "eth_getSystemTxsByBlockHash",
  ],
  transactions: [
    "eth_getTransactionByHash",
    "eth_getTransactionReceipt",
    "eth_getTransactionByBlockHashAndIndex",
    "eth_getTransactionByBlockNumberAndIndex",
  ],
  logs: ["eth_getLogs"],
  filters: [
    "eth_newFilter",
    "eth_newBlockFilter",
    "eth_newPendingTransactionFilter",
    "eth_newFinalizedHeaderFilter",
    "eth_getFilterChanges",
    "eth_getFilterLogs",
    "eth_uninstallFilter",
  ],
  meta: [
    "eth_chainId",
    "eth_syncing",
    "eth_coinbase",
    "eth_accounts",
    "net_version",
    "net_listening",
    "net_peerCount",
    "web3_clientVersion",
    "web3_sha3",
  ],
};

/** Solana method memberships for each {@link SolanaRequestCategory}. */
export const SOLANA_CATEGORY_METHODS: Readonly<Record<SolanaRequestCategory, readonly string[]>> = {
  state: [
    "getAccountInfo",
    "getBalance",
    "getMultipleAccounts",
    "getProgramAccounts",
    "getTokenAccountBalance",
    "getTokenAccountsByDelegate",
    "getTokenAccountsByOwner",
    "getTokenLargestAccounts",
    "getTokenSupply",
    "getSupply",
    "getLargestAccounts",
    "getMinimumBalanceForRentExemption",
    "getStakeMinimumDelegation",
    "getVoteAccounts",
    "getLeaderSchedule",
    "getInflationGovernor",
    "getInflationRate",
    "getInflationReward",
  ],
  blocks: [
    "getSlot",
    "getBlockHeight",
    "getBlock",
    "getBlocks",
    "getBlocksWithLimit",
    "getBlockTime",
    "getBlockCommitment",
    "getBlockProduction",
    "getFirstAvailableBlock",
    "getEpochInfo",
    "getEpochSchedule",
    "getLatestBlockhash",
    "isBlockhashValid",
    "getSlotLeader",
    "getSlotLeaders",
  ],
  transactions: [
    "getTransaction",
    "getTransactionCount",
    "getSignaturesForAddress",
    "getSignatureStatuses",
    "getRecentPrioritizationFees",
    "getFeeForMessage",
    "simulateTransaction",
  ],
  writes: ["sendTransaction", "requestAirdrop"],
  meta: ["getGenesisHash", "getVersion", "getHealth", "getIdentity", "getClusterNodes", "minimumLedgerSlot"],
};

/** Tron native HTTP API method memberships (normalized without leading `/`) for each {@link TronRequestCategory}. */
export const TRON_CATEGORY_METHODS: Readonly<Record<TronRequestCategory, readonly string[]>> = {
  state: [
    "wallet/getaccount",
    "wallet/getaccountresource",
    "wallet/getaccountnet",
    "wallet/getaccountbalance",
    "wallet/getcontract",
    "wallet/getcontractinfo",
    "wallet/triggerconstantcontract",
    "wallet/getassetissuebyid",
    "wallet/getassetissuebyname",
    "wallet/getassetissuelist",
    "wallet/getreward",
    "wallet/getbrokerage",
    "walletsolidity/getaccount",
    "walletsolidity/triggerconstantcontract",
    "walletsolidity/getreward",
    "walletsolidity/getbrokerage",
  ],
  gas: [
    "wallet/estimateenergy",
    "wallet/getenergyprices",
    "wallet/getbandwidthprices",
    "wallet/getburn",
    "walletsolidity/estimateenergy",
    "walletsolidity/getburn",
  ],
  writes: [
    "wallet/broadcasttransaction",
    "wallet/broadcasthex",
    "wallet/createtransaction",
    "wallet/triggersmartcontract",
    "wallet/deploycontract",
    "wallet/freezebalancev2",
    "wallet/unfreezebalancev2",
    "wallet/delegateresource",
    "wallet/undelegateresource",
    "wallet/withdrawbalance",
    "wallet/votewitnessaccount",
    "wallet/createaccount",
    "wallet/transferasset",
  ],
  blocks: [
    "wallet/getnowblock",
    "wallet/getblockbynum",
    "wallet/getblockbyid",
    "wallet/getblockbylatestnum",
    "wallet/getblockbylimitnext",
    "walletsolidity/getnowblock",
    "walletsolidity/getblockbynum",
    "walletsolidity/getblockbyid",
  ],
  transactions: [
    "wallet/gettransactionbyid",
    "wallet/gettransactioninfobyid",
    "wallet/gettransactioninfobyblocknum",
    "walletsolidity/gettransactionbyid",
    "walletsolidity/gettransactioninfobyid",
    "walletsolidity/gettransactioninfobyblocknum",
  ],
  logs: ["eth_getLogs"],
  meta: [
    "wallet/getchainparameters",
    "wallet/getnodeinfo",
    "wallet/listwitnesses",
    "wallet/validateaddress",
  ],
};

const ALL_CATEGORIES: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "state",
  "gas",
  "writes",
  "blocks",
  "transactions",
  "logs",
  "filters",
  "meta",
  "debug",
  "trace",
]);

let evmMethodMap: ReadonlyMap<string, EvmRequestCategory> | undefined;
let solanaMethodMap: ReadonlyMap<string, SolanaRequestCategory> | undefined;
let tronMethodMap: ReadonlyMap<string, TronRequestCategory> | undefined;

function getEvmMethodMap(): ReadonlyMap<string, EvmRequestCategory> {
  return (evmMethodMap ??= new Map(
    Object.entries(EVM_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as EvmRequestCategory] as const),
    ),
  ));
}

function getSolanaMethodMap(): ReadonlyMap<string, SolanaRequestCategory> {
  return (solanaMethodMap ??= new Map(
    Object.entries(SOLANA_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as SolanaRequestCategory] as const),
    ),
  ));
}

function getTronMethodMap(): ReadonlyMap<string, TronRequestCategory> {
  return (tronMethodMap ??= new Map(
    Object.entries(TRON_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as TronRequestCategory] as const),
    ),
  ));
}

function categorizeEvmMethod(method: string): RequestCategory | undefined {
  const direct = getEvmMethodMap().get(method);
  if (direct) return direct;
  if (method.startsWith("debug_")) return "debug";
  if (method.startsWith("trace_")) return "trace";
  return undefined;
}

function categorizeSolanaMethod(method: string): RequestCategory | undefined {
  return getSolanaMethodMap().get(method);
}

function categorizeTronMethod(method: string): RequestCategory | undefined {
  const normalized = method.startsWith("/") ? method.slice(1).toLowerCase() : method.toLowerCase();
  return getTronMethodMap().get(normalized) ?? categorizeEvmMethod(method);
}

/** Classify an EVM, Solana, or Tron RPC method into its {@link RequestCategory}, or undefined if unknown. */
export function categorizeRpcMethod(method: string, protocol: "evm" | "solana" | "tron"): RequestCategory | undefined {
  if (protocol === "solana") return categorizeSolanaMethod(method);
  if (protocol === "tron") return categorizeTronMethod(method);
  return categorizeEvmMethod(method);
}

/** Validate a {@link RequestScope} upfront so typos fail at configuration time. */
export function validateRequestScope(scope: RequestScope | undefined, label = "smart-rpc scope"): void {
  if (scope === undefined) return;
  const spec: RequestScopeConfig = Array.isArray(scope) ? { allow: scope } : (scope as RequestScopeConfig);
  for (const field of ["allow", "deny"] as const) {
    for (const category of spec[field] ?? []) {
      if (!ALL_CATEGORIES.has(category)) {
        throw new Error(`${label}.${field} contains unknown request category "${String(category)}".`);
      }
    }
  }
}

function compileWithCategorizer(
  scope: RequestScope | undefined,
  categorize: (method: string) => RequestCategory | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  if (scope === undefined) return undefined;
  validateRequestScope(scope);
  const spec: RequestScopeConfig = Array.isArray(scope) ? { allow: scope } : (scope as RequestScopeConfig);
  const allowCategories = spec.allow ? new Set<string>(spec.allow) : undefined;
  const denyCategories = spec.deny ? new Set<string>(spec.deny) : undefined;
  const allowMethods = spec.allowMethods ? new Set<string>(spec.allowMethods) : undefined;
  const denyMethods = spec.denyMethods ? new Set<string>(spec.denyMethods) : undefined;
  const allowlistMode = allowCategories !== undefined || allowMethods !== undefined;

  return (method: string): boolean => {
    if (denyMethods?.has(method)) return false;
    if (identityMethod !== undefined && method === identityMethod) return true;
    const category = categorize(method);
    if (category !== undefined && denyCategories?.has(category)) return false;
    if (!allowlistMode) return true;
    if (allowMethods?.has(method)) return true;
    return category !== undefined && allowCategories?.has(category) === true;
  };
}

/** Tree-shakeable EVM-only scope compiler. */
export function compileEvmRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeEvmMethod, identityMethod);
}

/** Tree-shakeable Solana-only scope compiler. */
export function compileSolanaRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeSolanaMethod, identityMethod);
}

/** Tree-shakeable Tron-only scope compiler. */
export function compileTronRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeTronMethod, identityMethod);
}

/**
 * Compile a {@link RequestScope} into a fast predicate.
 * When `identityMethod` is provided (e.g. `eth_chainId` / `getGenesisHash`), it stays permitted under
 * allowlists unless explicitly blocked in `denyMethods`, so chain identity checks continue working.
 */
export function compileRequestScope(
  scope: RequestScope | undefined,
  protocol: "evm" | "solana" | "tron",
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  if (protocol === "solana") return compileSolanaRequestScope(scope, identityMethod);
  if (protocol === "tron") return compileTronRequestScope(scope, identityMethod);
  return compileEvmRequestScope(scope, identityMethod);
}
