import { toError } from "@smart-rpc/core/error-util";
import { isRangeLimitError } from "@smart-rpc/core/evm-methods";
import type { RpcPool } from "@smart-rpc/core/types";
import { numericBlock } from "./capabilities.js";

export interface LogRangeOptions {
  /** Provider-specific inclusive range limit, not a chain-wide constant. Default: 1000. */
  maxBlockRange?: number | undefined;
  /** Minimum inclusive block range to bisect down to on provider restriction errors. Default: 1. */
  minBlockRange?: number | undefined;
  /** Recursively bisect chunks that fail with a provider restriction error. Default: true. */
  autoBisect?: boolean | undefined;
  /** Bound total upstream requests across initial splits and bisections. Default: 100. */
  maxRequests?: number | undefined;
  chainId?: string | undefined;
  signal?: AbortSignal | undefined;
}

interface LogChunk {
  readonly start: bigint;
  readonly end: bigint;
  logs: readonly unknown[];
}

/**
 * Split an explicit numeric log range while retaining the pool's shared operation budget.
 * When `autoBisect` is enabled, chunks that fail with a provider restriction error are recursively
 * bisected down to `minBlockRange` within the total `maxRequests` budget.
 * No partial log list is returned if any split fails. Tags/hashes are sent unchanged.
 */
export async function requestLogs(
  pool: Pick<RpcPool, "request" | "requestBatch">,
  filter: Readonly<Record<string, unknown>>,
  options: LogRangeOptions = {},
): Promise<unknown[]> {
  const {
    maxBlockRange = 1_000,
    minBlockRange = 1,
    autoBisect = true,
    maxRequests = 100,
    chainId,
    signal,
  } = options;
  if (
    !Number.isSafeInteger(maxBlockRange) || maxBlockRange < 1 ||
    !Number.isSafeInteger(minBlockRange) || minBlockRange < 1 ||
    !Number.isSafeInteger(maxRequests) || maxRequests < 1
  ) {
    throw new Error("requestLogs limits must be positive safe integers.");
  }
  if (minBlockRange > maxBlockRange) {
    throw new Error(`requestLogs minBlockRange (${minBlockRange}) cannot exceed maxBlockRange (${maxBlockRange}).`);
  }
  const from = numericBlock(filter.fromBlock);
  const to = numericBlock(filter.toBlock);
  if (filter.blockHash !== undefined || from === undefined || to === undefined || from > to) {
    const result = await pool.request({ chainId, method: "eth_getLogs", params: [filter], signal });
    if (!Array.isArray(result)) throw new Error("eth_getLogs returned a non-array result.");
    return result;
  }
  const width = BigInt(maxBlockRange);
  const minWidth = BigInt(minBlockRange);
  const count = (to - from) / width + 1n;
  if (count > BigInt(maxRequests)) {
    throw new Error(`Log range needs ${count} requests, exceeding maxRequests ${maxRequests}.`);
  }

  let chunks: LogChunk[] = [];
  for (let start = from; start <= to; start += width) {
    const end = start + width - 1n;
    chunks.push({ start, end: end > to ? to : end, logs: [] });
  }
  let pending: readonly LogChunk[] = chunks;
  let remaining = maxRequests;

  while (pending.length > 0) {
    remaining -= pending.length;
    const results = await pool.requestBatch(
      pending.map(({ start, end }) => ({
        chainId,
        method: "eth_getLogs",
        params: [{ ...filter, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}` }],
        signal,
      })),
    );
    const failures: { readonly chunk: LogChunk; readonly reason: unknown; readonly bisectable: boolean }[] = [];
    let nonArray = false;

    for (let i = 0; i < pending.length; i += 1) {
      const chunk = pending[i];
      const result = results[i];
      if (result.status === "rejected") {
        const bisectable = autoBisect && chunk.end - chunk.start + 1n > minWidth && isRangeLimitError(toError(result.reason));
        failures.push({ chunk, reason: result.reason, bisectable });
      } else if (!Array.isArray(result.value)) {
        nonArray = true;
      } else {
        chunk.logs = result.value;
      }
    }

    if (failures.some((failure) => !failure.bisectable)) {
      throw new AggregateError(
        failures.map((failure) => failure.reason),
        "One or more log ranges failed; no partial result was returned.",
      );
    }
    if (nonArray) throw new Error("eth_getLogs returned a non-array result.");
    if (failures.length === 0) {
      pending = [];
    } else {
      const needed = failures.length * 2;
      if (needed > remaining) {
        throw new AggregateError(
          failures.map((failure) => failure.reason),
          `Log range bisection needs ${needed} more requests, exceeding maxRequests ${maxRequests}; no partial result was returned.`,
        );
      }
      const splits = new Map<LogChunk, readonly [LogChunk, LogChunk]>();
      const nextPending: LogChunk[] = [];
      for (const { chunk } of failures) {
        const mid = chunk.start + (chunk.end - chunk.start) / 2n;
        const left: LogChunk = { start: chunk.start, end: mid, logs: [] };
        const right: LogChunk = { start: mid + 1n, end: chunk.end, logs: [] };
        splits.set(chunk, [left, right]);
        nextPending.push(left, right);
      }
      chunks = chunks.flatMap((chunk) => splits.get(chunk) ?? [chunk]);
      pending = nextPending;
    }
  }

  const logs: unknown[] = [];
  for (const chunk of chunks) {
    for (const log of chunk.logs) logs.push(log);
  }
  return logs;
}
