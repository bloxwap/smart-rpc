import { isPrecompileCall } from "@smart-rpc/core/pin";
import { parseQuantity } from "@smart-rpc/core/quantity";

/** Endpoint facts. Omitted values are unknown, never a promise of provider support. */
export type EvmBlockTag = "latest" | "pending" | "safe" | "finalized" | "earliest";

export interface EthereumEndpointCapabilities {
  /** Historical state access, distinct from historical blocks, receipts and logs. */
  archive?: boolean | undefined;
  blockTags?: readonly EvmBlockTag[] | undefined;
  debug?: boolean | undefined;
  trace?: boolean | undefined;
  subscriptions?: boolean | undefined;
  /** Whether latest state may be rewritten to a numeric block. */
  pinning?: boolean | undefined;
  /** False when this endpoint cannot execute chain-specific read precompiles such as HyperCore 0x...0800-0x...08ff. */
  precompiles?: boolean | undefined;
  /** HTTP batching remains opt-in through the transport's batch option. */
  batch?: boolean | undefined;
  maxBatchSize?: number | undefined;
  maxLogBlockRange?: number | undefined;
  maxLogTopics?: number | undefined;
}

const STATE_SLOTS: ReadonlyMap<string, number> = /* @__PURE__ */ new Map([
  ["eth_call", 1],
  ["eth_estimateGas", 1],
  ["eth_getBalance", 1],
  ["eth_getCode", 1],
  ["eth_getTransactionCount", 1],
  ["eth_getStorageAt", 2],
  ["eth_getProof", 2],
  ["debug_traceCall", 1],
  ["trace_call", 2],
]);

const BLOCK_SLOTS: ReadonlyMap<string, number> = /* @__PURE__ */ new Map([
  ["eth_getBlockByNumber", 0],
  ["eth_getSystemTxsByBlockNumber", 0],
  ["eth_getBlockTransactionCountByNumber", 0],
  ["eth_getUncleCountByBlockNumber", 0],
  ["eth_getTransactionByBlockNumberAndIndex", 0],
  ["eth_getUncleByBlockNumberAndIndex", 0],
  ["eth_feeHistory", 1],
  ["debug_traceBlockByNumber", 0],
  ["trace_block", 0],
]);

const TAGS: ReadonlySet<string> = /* @__PURE__ */ new Set(["latest", "pending", "safe", "finalized", "earliest"]);

/** Methods that execute a call object in params[0], so a call to a precompile needs `precompiles` support. */
const PRECOMPILE_CALL_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_call",
  "eth_estimateGas",
  "eth_createAccessList",
  "debug_traceCall",
]);

/** Test request selectors without rewriting finality, historical state, or extension fields. */
export function supportsEvmRequest(
  capabilities: EthereumEndpointCapabilities | undefined,
  request: { method: string; params?: unknown },
): boolean {
  if (typeof request !== "object" || request === null || typeof request.method !== "string") return false;
  if (!capabilities) return true;
  const { method } = request;
  if (capabilities.debug === false && method.startsWith("debug_")) return false;
  if (capabilities.trace === false && method.startsWith("trace_")) return false;
  if (capabilities.subscriptions === false && (method === "eth_subscribe" || method === "eth_unsubscribe")) return false;
  const params = Array.isArray(request.params) ? request.params : [];
  if (capabilities.precompiles === false && PRECOMPILE_CALL_METHODS.has(method) && isPrecompileCall(params[0])) return false;
  const stateSlot = STATE_SLOTS.get(method);
  const blockSlot = stateSlot ?? BLOCK_SLOTS.get(method);
  if (blockSlot !== undefined) {
    const selector: unknown = params[blockSlot] ?? (stateSlot !== undefined ? "latest" : undefined);
    if (!supportsSelector(capabilities, selector, stateSlot !== undefined)) return false;
  }
  if (method !== "eth_getLogs") return true;
  const filter: unknown = params[0];
  if (!isRecord(filter)) return true; // Let the server report malformed parameters.
  if (capabilities.maxLogTopics !== undefined && Array.isArray(filter.topics) && filter.topics.length > capabilities.maxLogTopics) return false;
  if (filter.blockHash !== undefined) return true;
  if (!supportsSelector(capabilities, filter.fromBlock ?? "latest", false) || !supportsSelector(capabilities, filter.toBlock ?? "latest", false)) return false;
  if (capabilities.maxLogBlockRange === undefined) return true;
  const fromNum = parseQuantity(filter.fromBlock);
  const toNum = parseQuantity(filter.toBlock);
  if (fromNum !== null && toNum !== null) {
    return toNum < fromNum || toNum - fromNum + 1 <= capabilities.maxLogBlockRange;
  }
  const from = numericBlock(filter.fromBlock);
  const to = numericBlock(filter.toBlock);
  if (from === undefined || to === undefined || to < from) return true;
  if (!Number.isSafeInteger(capabilities.maxLogBlockRange) || capabilities.maxLogBlockRange < 1) return false;
  return to - from + 1n <= BigInt(capabilities.maxLogBlockRange);
}

function supportsSelector(capabilities: EthereumEndpointCapabilities, selector: unknown, state: boolean): boolean {
  if (isRecord(selector)) {
    if (selector.blockHash !== undefined && state && capabilities.archive === false) return false;
    return selector.blockNumber === undefined || supportsScalarSelector(capabilities, selector.blockNumber, state);
  }
  return supportsScalarSelector(capabilities, selector, state);
}

function supportsScalarSelector(capabilities: EthereumEndpointCapabilities, selector: unknown, state: boolean): boolean {
  if (typeof selector === "string" && TAGS.has(selector)) {
    if (state && selector === "earliest" && capabilities.archive === false) return false;
    return capabilities.blockTags === undefined || capabilities.blockTags.includes(selector as EvmBlockTag);
  }
  return !(state && capabilities.archive === false && isHexQuantity(selector));
}

function isHexQuantity(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 3 || value.length > 66 || value.charCodeAt(0) !== 48 || value.charCodeAt(1) !== 120) {
    return false;
  }
  for (let i = 2; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 102) || (code >= 65 && code <= 70))) {
      return false;
    }
  }
  return true;
}

export function numericBlock(value: unknown): bigint | undefined {
  return isHexQuantity(value) ? BigInt(value) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateCapabilities(value: EthereumEndpointCapabilities | undefined): void {
  for (const key of ["maxBatchSize", "maxLogBlockRange", "maxLogTopics"] as const) {
    const limit = value?.[key];
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
      throw new Error(`ethereum() capabilities.${key} must be a positive safe integer.`);
    }
  }
}
