import {
  compileWithCategorizer,
  type EvmRequestCategory,
  type RequestCategory,
  type RequestScope,
} from "./scope-common.js";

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

let evmMethodMap: ReadonlyMap<string, EvmRequestCategory> | undefined;

function getEvmMethodMap(): ReadonlyMap<string, EvmRequestCategory> {
  return (evmMethodMap ??= new Map(
    Object.entries(EVM_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as EvmRequestCategory] as const),
    ),
  ));
}

export function categorizeEvmMethod(method: string): RequestCategory | undefined {
  const direct = getEvmMethodMap().get(method);
  if (direct) return direct;
  if (method.startsWith("debug_")) return "debug";
  if (method.startsWith("trace_")) return "trace";
  return undefined;
}

/** Tree-shakeable EVM-only scope compiler. */
export function compileEvmRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeEvmMethod, identityMethod);
}
