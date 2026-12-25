/**
 * Native JSON-RPC 2.0 HTTP client and O(1) immediate-flush wire batcher for EVM endpoints.
 *
 * Avoids importing `viem` on the HTTP path, eliminates redundant `response.clone()` error rewrites,
 * and flushes full wire batches immediately instead of waiting out the `wait` timer.
 * @module
 */

import { retryAfterMs } from "@smart-rpc/core/breaker";
import { MAX_TIMER_MS } from "@smart-rpc/core/constants";
import { abortError } from "@smart-rpc/core/error-util";
import { isIdempotentMethod } from "@smart-rpc/core/evm-methods";
import {
  defaultPublicUrl,
  readResponseText,
  redactError as coreRedactError,
  resolveMaxResponseBytes,
  urlRedactionPairs,
} from "@smart-rpc/core/http-util";

import type { ViemConnection, ViemConnectionOptions } from "./viem.js";

const MAX_RATE_LIMIT_RESET_MS = 300_000;
const UNIX_EPOCH_SECONDS_THRESHOLD = 1_000_000_000;
/** Above this a reset is an epoch in milliseconds (an epoch in seconds stays below it until the year 33658). */
const UNIX_EPOCH_MILLISECONDS_THRESHOLD = 1_000_000_000_000;

let nextRpcId = 1;

interface PendingBatchItem {
  id: number;
  serialized: string;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
  settled: boolean;
}

interface BatchSlot {
  items: PendingBatchItem[];
  activeMembers: number;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | undefined;
  dispatched: boolean;
}

export function createHttpConnection(
  url: string,
  parsed: URL,
  options: ViemConnectionOptions,
): ViemConnection {
  const { wait, batchSize, enabled: batchEnabled } = resolveBatchConfig(options.batch);
  const maxResponseBytes = resolveMaxResponseBytes(options.maxResponseBytes, "connectViem() maxResponseBytes");
  const { fetchUrl, baseHeaders } = buildRequestConfig(parsed, options.headers);
  const isBatchable = options.isBatchable ?? isIdempotentMethod;
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== url
    ? urlRedactionPairs(url, effectivePublicUrl, [[fetchUrl, effectivePublicUrl]])
    : [];
  const hint = retryHint();
  const activeBatches = new Set<BatchSlot>();
  let currentBatch: BatchSlot | undefined;
  let closed = false;

  const getFetch = (): NonNullable<ViemConnectionOptions["fetchFn"]> => options.fetchFn ?? globalThis.fetch;

  const finalizeError = (error: unknown): unknown => {
    const redacted = redactionPairs.length > 0 ? coreRedactError(error, redactionPairs) : error;
    const waited = hint.take();
    return waited > 0 ? attachRetryAfter(redacted, waited) : redacted;
  };

  const sendSingle = async (
    method: string,
    params: unknown,
    signal: AbortSignal | undefined,
  ): Promise<unknown> => {
    if (signal?.aborted) throw abortError(signal);
    const id = nextRpcId++;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let effectiveSignal = signal;
    if (effectiveSignal === undefined && options.timeout > 0) {
      controller = new AbortController();
      effectiveSignal = controller.signal;
      timer = setTimeout(() => {
        timer = undefined;
        controller!.abort(Object.assign(new Error(`RPC request timed out after ${options.timeout}ms.`), { name: "TimeoutError" }));
      }, options.timeout);
      timer.unref?.();
    }
    try {
      const response = await getFetch()(fetchUrl, {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? [] }),
        signal: effectiveSignal,
        redirect: "error",
      });
      hint.record(response);
      const text = await readResponseText(response, maxResponseBytes);
      const body = parseJson(text);
      const envelope = isRecord(body) ? body : undefined;
      if (envelope && hasRpcError(envelope)) {
        throw rpcItemError(envelope.error, response);
      }
      if (!response.ok) {
        throw httpFailureError(response, envelope, text);
      }
      if (!envelope || !Object.hasOwn(envelope, "result")) {
        throw responseError("Invalid JSON-RPC response: missing result.", response);
      }
      return envelope.result;
    } catch (error) {
      throw finalizeError(error);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const dispatchBatch = async (slot: BatchSlot): Promise<void> => {
    slot.dispatched = true;
    const live = slot.items.filter((item) => !item.settled);
    let body = "[";
    for (let i = 0; i < live.length; i += 1) {
      if (i > 0) body += ",";
      body += live[i]!.serialized;
    }
    body += "]";
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (options.timeout > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        slot.controller.abort(Object.assign(new Error(`RPC batch timed out after ${options.timeout}ms.`), { name: "TimeoutError" }));
      }, options.timeout);
      timer.unref?.();
    }
    try {
      const response = await getFetch()(fetchUrl, {
        method: "POST",
        headers: baseHeaders,
        body,
        signal: slot.controller.signal,
        redirect: "error",
      });
      hint.record(response);
      const text = await readResponseText(response, maxResponseBytes);
      const parsedBody = parseJson(text);
      if (!response.ok) {
        const envelope = isRecord(parsedBody) ? parsedBody : undefined;
        const failure = finalizeError(
          envelope && hasRpcError(envelope)
            ? rpcItemError(envelope.error, response)
            : httpFailureError(response, envelope, text),
        );
        rejectRemaining(live, failure);
        return;
      }
      if (Array.isArray(parsedBody)) {
        settleBatchArray(live, parsedBody, response, finalizeError);
        return;
      }
      if (isRecord(parsedBody) && Object.hasOwn(parsedBody, "error")) {
        rejectRemaining(live, finalizeError(rpcItemError(parsedBody.error, response)));
        return;
      }
      rejectRemaining(live, finalizeError(responseError("Invalid JSON-RPC batch response.", response)));
    } catch (error) {
      rejectRemaining(live, finalizeError(error));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      for (let i = 0; i < live.length; i += 1) {
        const item = live[i]!;
        if (item.onAbort && item.signal) item.signal.removeEventListener("abort", item.onAbort);
      }
      activeBatches.delete(slot);
    }
  };

  const enqueueBatch = (
    method: string,
    params: unknown,
    signal: AbortSignal | undefined,
  ): Promise<unknown> => {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const id = nextRpcId++;
    let serialized: string;
    try {
      serialized = JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? [] });
    } catch (error) {
      return Promise.reject(finalizeError(error));
    }
    let slot = currentBatch;
    if (!slot) {
      slot = {
        items: [],
        activeMembers: 0,
        controller: new AbortController(),
        timer: undefined,
        dispatched: false,
      };
      currentBatch = slot;
      activeBatches.add(slot);
    }
    const targetSlot = slot;
    return new Promise<unknown>((resolve, reject) => {
      const item: PendingBatchItem = {
        id,
        serialized,
        resolve,
        reject,
        signal,
        onAbort: undefined,
        settled: false,
      };
      targetSlot.activeMembers += 1;
      if (signal) {
        const onAbort = (): void => {
          /* v8 ignore next -- @preserve listener is removed once settled */
          if (item.settled) return;
          item.settled = true;
          targetSlot.activeMembers -= 1;
          reject(abortError(signal));
          if (targetSlot.activeMembers === 0) {
            if (targetSlot.timer !== undefined) {
              clearTimeout(targetSlot.timer);
              targetSlot.timer = undefined;
            }
            if (currentBatch === targetSlot) currentBatch = undefined;
            if (targetSlot.dispatched) {
              targetSlot.controller.abort();
            } else {
              activeBatches.delete(targetSlot);
            }
          }
        };
        item.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      targetSlot.items.push(item);
      if (targetSlot.items.length === batchSize) {
        if (targetSlot.timer !== undefined) {
          clearTimeout(targetSlot.timer);
          targetSlot.timer = undefined;
        }
        currentBatch = undefined;
        void dispatchBatch(targetSlot);
      } else if (targetSlot.items.length === 1) {
        targetSlot.timer = setTimeout(() => {
          targetSlot.timer = undefined;
          currentBatch = undefined;
          void dispatchBatch(targetSlot);
        }, wait);
      }
    });
  };

  return {
    url,
    kind: "http",
    retryAfter: hint.take,
    close(): void {
      if (closed) return;
      closed = true;
      currentBatch = undefined;
      const reason = new Error("Connection is closed.");
      for (const slot of activeBatches) {
        if (slot.timer !== undefined) {
          clearTimeout(slot.timer);
          slot.timer = undefined;
        }
        slot.controller.abort(reason);
        rejectRemaining(slot.items, reason);
      }
      activeBatches.clear();
    },
    async subscribe(): Promise<never> {
      if (closed) throw new Error("Connection is closed.");
      throw new Error("Subscriptions require a documented WebSocket endpoint.");
    },
    call(args, callOptions): Promise<unknown> {
      if (closed) return Promise.reject(new Error("Connection is closed."));
      if (batchEnabled && isBatchable(args.method)) {
        return enqueueBatch(args.method, args.params, callOptions?.signal);
      }
      return sendSingle(args.method, args.params, callOptions?.signal);
    },
  };
}

function resolveBatchConfig(
  options: ViemConnectionOptions["batch"],
): { enabled: boolean; wait: number; batchSize: number } {
  const config = typeof options === "object" && options !== null ? options : {};
  const wait = config.wait ?? 0;
  const batchSize = config.batchSize ?? 1_000;
  if (!Number.isFinite(wait) || wait < 0) throw new Error("batch.wait must be a non-negative finite number.");
  if (wait > MAX_TIMER_MS) throw new Error(`batch.wait must not exceed ${MAX_TIMER_MS}ms.`);
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error("batch.batchSize must be a positive safe integer.");
  return { enabled: Boolean(options), wait, batchSize };
}

function safeDecodeComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function buildRequestConfig(
  parsed: URL,
  headers: Readonly<Record<string, string>> | undefined,
): { fetchUrl: string; baseHeaders: Record<string, string> } {
  const baseHeaders: Record<string, string> = headers
    ? { "content-type": "application/json", ...headers }
    : { "content-type": "application/json" };
  if (parsed.username === "" && parsed.password === "") {
    return { fetchUrl: parsed.href, baseHeaders };
  }
  const clean = new URL(parsed.href);
  clean.username = "";
  clean.password = "";
  const hasAuth = headers !== undefined && Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
  if (!hasAuth) {
    const credentials = `${safeDecodeComponent(parsed.username)}:${safeDecodeComponent(parsed.password)}`;
    baseHeaders.authorization = `Basic ${encodeBase64Utf8(credentials)}`;
  }
  return { fetchUrl: clean.href, baseHeaders };
}

function settleBatchArray(
  live: readonly PendingBatchItem[],
  entries: readonly unknown[],
  response: Response,
  finalizeError: (error: unknown) => unknown,
): void {
  // Fast path: most nodes preserve batch order, avoiding a Map allocation.
  let inOrder = entries.length === live.length;
  if (inOrder) {
    for (let i = 0; i < live.length; i += 1) {
      const entry = entries[i];
      if (!isRecord(entry) || entry.id !== live[i]!.id) {
        inOrder = false;
        break;
      }
    }
  }
  let byId: Map<number, Record<string, unknown>> | undefined;
  if (!inOrder) {
    byId = new Map();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!isRecord(entry)) continue;
      const numericId = typeof entry.id === "number" ? entry.id : typeof entry.id === "string" ? Number(entry.id) : Number.NaN;
      if (Number.isSafeInteger(numericId)) byId.set(numericId, entry);
    }
  }
  for (let i = 0; i < live.length; i += 1) {
    const item = live[i]!;
    if (item.settled) continue;
    const entry = inOrder ? (entries[i] as Record<string, unknown>) : byId!.get(item.id);
    if (item.onAbort && item.signal) item.signal.removeEventListener("abort", item.onAbort);
    item.settled = true;
    if (!entry) {
      item.reject(finalizeError(responseError("Batch JSON-RPC response missing item.", response)));
    } else if (hasRpcError(entry)) {
      item.reject(finalizeError(rpcItemError(entry.error, response)));
    } else if (!Object.hasOwn(entry, "result")) {
      item.reject(finalizeError(responseError("Invalid JSON-RPC response: missing result.", response)));
    } else {
      item.resolve(entry.result);
    }
  }
}

function rejectRemaining(items: readonly PendingBatchItem[], error: unknown): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.settled) continue;
    if (item.onAbort && item.signal) item.signal.removeEventListener("abort", item.onAbort);
    item.settled = true;
    item.reject(error);
  }
}

function rpcItemError(raw: unknown, response: Response): Error {
  const rpcError = isRecord(raw) ? raw : undefined;
  const message = typeof rpcError?.message === "string" ? rpcError.message : "JSON-RPC request failed.";
  const error = responseError(message, response);
  if (typeof rpcError?.code === "number") Object.defineProperty(error, "code", { value: rpcError.code });
  if (rpcError && Object.hasOwn(rpcError, "data")) Object.defineProperty(error, "data", { value: rpcError.data });
  return error;
}

function httpFailureError(response: Response, envelope: Record<string, unknown> | undefined, text: string): Error {
  if (envelope && !("result" in envelope) && typeof envelope.message === "string") {
    const error = responseError(envelope.message, response);
    Object.defineProperty(error, "code", { value: -32000 });
    Object.defineProperty(error, "data", { value: envelope });
    return error;
  }
  const snippet = text.trim().slice(0, 500);
  const message = snippet !== "" ? `HTTP request failed (${response.status}): ${snippet}` : `HTTP request failed (${response.status}).`;
  const error = responseError(message, response);
  if (snippet !== "") Object.defineProperty(error, "details", { value: snippet, configurable: true, writable: true });
  return error;
}

function responseError(message: string, response: Response): Error {
  const error = new Error(message);
  Object.defineProperty(error, "status", { value: response.status });
  Object.defineProperty(error, "headers", { configurable: true, value: response.headers });
  return error;
}

function parseJson(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function hasRpcError(record: Record<string, unknown>): boolean {
  return (record.error !== null && record.error !== undefined) || (Object.hasOwn(record, "error") && !Object.hasOwn(record, "result"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rateLimitResetMs(headers: Headers, now: number): number {
  const raw = headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset");
  if (raw === null) return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(now)) return 0;
  const ms = n > UNIX_EPOCH_MILLISECONDS_THRESHOLD
    ? Math.max(0, Math.ceil(n - now))
    : n > UNIX_EPOCH_SECONDS_THRESHOLD
      ? Math.max(0, Math.ceil(n * 1_000 - now))
      : Math.ceil(n * 1_000);
  return Math.min(MAX_RATE_LIMIT_RESET_MS, ms);
}

function retryHint(): { record: (response: Response) => void; take: () => number } {
  let until = 0;
  return {
    record(response: Response): void {
      if (response.status !== 429 && response.status !== 503) return;
      const now = Date.now();
      const asked = retryAfterMs({ headers: response.headers }, now) || rateLimitResetMs(response.headers, now);
      if (asked > 0) until = Math.max(until, now + asked);
    },
    take(): number {
      if (until === 0) return 0;
      const left = Math.max(0, until - Date.now());
      until = 0;
      return left;
    },
  };
}

export function attachRetryAfter(error: unknown, ms: number): unknown {
  if (typeof error !== "object" || error === null) return error;
  if (!Number.isFinite(ms) || ms <= 0) return error;
  if (retryAfterMs(error) > 0) return error;
  const seconds = Math.max(1, Math.ceil(ms / 1_000));
  const existing = "headers" in error && error.headers instanceof Headers ? new Headers(error.headers) : new Headers();
  existing.set("retry-after", String(seconds));
  try {
    Object.defineProperty(error, "headers", {
      configurable: true,
      value: existing,
    });
    return error;
  } catch {
    const record = error as Record<string, unknown>;
    const clone = new Error(typeof record.message === "string" ? record.message : "RPC request failed.", { cause: error });
    if (typeof record.name === "string") clone.name = record.name;
    if (typeof record.status === "number") Object.defineProperty(clone, "status", { value: record.status });
    if (typeof record.code === "number") Object.defineProperty(clone, "code", { value: record.code });
    Object.defineProperty(clone, "headers", { configurable: true, value: existing });
    return clone;
  }
}
