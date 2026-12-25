import { toError } from "@smart-rpc/core/error-util";
import { isRangeLimitError } from "@smart-rpc/core/evm-methods";
import type { RpcPool, RpcRequest } from "@smart-rpc/core/types";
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
  /** Optional cap on chunks dispatched in one `requestBatch` wave. Omit to send each wave in one batch. */
  concurrency?: number | undefined;
  chainId?: string | undefined;
  signal?: AbortSignal | undefined;
}

interface LogChunk {
  readonly start: bigint;
  readonly end: bigint;
  logs: readonly unknown[];
}

const ADVERTISED_BLOCK_LIMIT =
  /(?:(?:limited to|max(?:imum)?|up to|at most|exceeds?|over)\s+(?:a\s+)?(?:block\s+range\s+(?:of\s+)?|range\s+(?:of\s+)?)?(\d+)\s+blocks?|(?:max(?:imum)?\s+)?block\s+range(?:\s+(?:is|of|limit|exceeded))?[:\s]+(\d+))/i;

/**
 * Split an explicit numeric log range while retaining the pool's shared operation budget.
 * When `autoBisect` is enabled, chunks that fail with a provider restriction error are recursively
 * split (jumping directly to an advertised block limit when present, otherwise bisecting) down to
 * `minBlockRange` within the total `maxRequests` budget.
 * No partial log list is returned if any split fails. Tags/hashes are sent unchanged.
 */
export async function requestLogs(
  pool: Pick<RpcPool, "request" | "requestBatch">,
  filter: Readonly<Record<string, unknown>>,
  options: LogRangeOptions = {},
): Promise<unknown[]> {
  if (typeof filter !== "object" || filter === null || Array.isArray(filter)) {
    throw new Error("requestLogs filter must be an object.");
  }
  const {
    maxBlockRange = 1_000,
    minBlockRange = 1,
    autoBisect = true,
    maxRequests = 100,
    concurrency,
    chainId,
    signal,
  } = typeof options === "object" && options !== null ? options : {};
  if (
    !Number.isSafeInteger(maxBlockRange) || maxBlockRange < 1 ||
    !Number.isSafeInteger(minBlockRange) || minBlockRange < 1 ||
    !Number.isSafeInteger(maxRequests) || maxRequests < 1 ||
    (concurrency !== undefined && (!Number.isSafeInteger(concurrency) || concurrency < 1))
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
    const requests: RpcRequest[] = pending.map(({ start, end }) => ({
      chainId,
      method: "eth_getLogs",
      params: [{ ...filter, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}` }],
      signal,
    }));
    const results = await dispatchWave(pool, requests, concurrency);
    const failures: { readonly chunk: LogChunk; readonly reason: unknown; readonly bisectable: boolean; readonly hint: bigint | undefined }[] = [];
    let nonArray = false;

    for (let i = 0; i < pending.length; i += 1) {
      const chunk = pending[i]!;
      const result = results[i];
      if (!result) {
        failures.push({ chunk, reason: new Error("Pool omitted a log batch result."), bisectable: false, hint: undefined });
      } else if (result.status === "rejected") {
        const error = toError(result.reason);
        const bisectable = autoBisect && chunk.end - chunk.start + 1n > minWidth && isRangeLimitError(error);
        const advertised = bisectable ? advertisedBlockLimit(error) : undefined;
        const hint = advertised !== undefined ? BigInt(Math.max(minBlockRange, advertised)) : undefined;
        failures.push({ chunk, reason: result.reason, bisectable, hint });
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
      const planned: { chunk: LogChunk; pieces: LogChunk[] }[] = [];
      let needed = 0;
      for (const { chunk, hint } of failures) {
        const span = chunk.end - chunk.start + 1n;
        const step = hint !== undefined && hint < span ? hint : (span + 1n) / 2n;
        const pieceCount = Number((span + step - 1n) / step);
        needed += pieceCount;
        if (needed > remaining) {
          throw new AggregateError(
            failures.map((failure) => failure.reason),
            `Log range bisection needs ${needed} more requests, exceeding maxRequests ${maxRequests}; no partial result was returned.`,
          );
        }
        const pieces: LogChunk[] = [];
        for (let start = chunk.start; start <= chunk.end; start += step) {
          const end = start + step - 1n;
          pieces.push({ start, end: end > chunk.end ? chunk.end : end, logs: [] });
        }
        planned.push({ chunk, pieces });
      }
      const splits = new Map<LogChunk, readonly LogChunk[]>();
      const nextPending: LogChunk[] = [];
      for (const { chunk, pieces } of planned) {
        splits.set(chunk, pieces);
        for (let i = 0; i < pieces.length; i += 1) nextPending.push(pieces[i]!);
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

async function dispatchWave(
  pool: Pick<RpcPool, "requestBatch">,
  requests: readonly RpcRequest[],
  concurrency: number | undefined,
): Promise<PromiseSettledResult<unknown>[]> {
  if (concurrency === undefined || requests.length <= concurrency) {
    return pool.requestBatch(requests);
  }
  const results: PromiseSettledResult<unknown>[] = [];
  for (let i = 0; i < requests.length; i += concurrency) {
    const slice = await pool.requestBatch(requests.slice(i, i + concurrency));
    for (let j = 0; j < slice.length; j += 1) results.push(slice[j]!);
  }
  return results;
}

function advertisedBlockLimit(error: Error): number | undefined {
  let smallest: number | undefined;
  const inspect = (candidate: unknown): void => {
    let current: unknown = candidate;
    for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
      const record = current as { message?: unknown; details?: unknown; cause?: unknown };
      for (const field of [record.message, record.details]) {
        if (typeof field !== "string") continue;
        const match = ADVERTISED_BLOCK_LIMIT.exec(field);
        const raw = match?.[1] ?? match?.[2];
        if (raw === undefined) continue;
        const parsed = Number(raw);
        if (Number.isSafeInteger(parsed) && parsed >= 1 && (smallest === undefined || parsed < smallest)) {
          smallest = parsed;
        }
      }
      current = record.cause;
    }
  };
  inspect(error);
  if ("errors" in error && Array.isArray(error.errors)) {
    for (let i = 0; i < error.errors.length; i += 1) inspect(error.errors[i]);
  }
  return smallest;
}
