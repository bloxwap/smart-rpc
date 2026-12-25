import {
  assertHttpUrl,
  defaultPublicUrl,
  joinSafeSubpath,
  readResponseText,
  redactToError,
  resolveMaxResponseBytes,
  urlRedactionPairs,
} from "@smart-rpc/core/http-util";
import type { EndpointCall } from "@smart-rpc/core/types";

import { isEsploraMethod, parseBitcoinHead } from "./methods.js";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface BitcoinCallerOptions {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly jsonRpcSupported?: boolean | undefined;
}

let nextId = 1;

function httpError(message: string, response: Response): Error {
  const err = new Error(message);
  Object.defineProperty(err, "status", { value: response.status });
  Object.defineProperty(err, "headers", { value: response.headers });
  return err;
}

/**
 * Dual-protocol Bitcoin caller supporting Bitcoin Core JSON-RPC and Esplora REST APIs.
 * On Esplora-only endpoints (`jsonRpcSupported: false`), `getblockhash(0)` and `getblockcount`
 * map transparently to `/block-height/0` and `/blocks/tip/height` for uniform identity & head checks.
 */
export function bitcoinCaller(options: BitcoinCallerOptions): EndpointCall {
  assertHttpUrl(options.url, "bitcoin() endpoint url");
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = resolveMaxResponseBytes(options.maxResponseBytes, "bitcoin() maxResponseBytes");
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(options.url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== options.url
    ? urlRedactionPairs(options.url, effectivePublicUrl)
    : [];
  const jsonHeaders: Record<string, string> = options.headers
    ? { "content-type": "application/json", accept: "application/json", ...options.headers }
    : { "content-type": "application/json", accept: "application/json" };

  const callEsplora = async (path: string, params: unknown, signal?: AbortSignal): Promise<unknown> => {
    if (!isEsploraMethod(path)) {
      throw new Error("Invalid Bitcoin Esplora path.");
    }
    const targetUrl = joinSafeSubpath(options.url, path);
    const isBroadcast = path === "/tx";
    const body = isBroadcast
      ? typeof params === "string"
        ? params
        : Array.isArray(params) && typeof params[0] === "string"
          ? params[0]
          : ""
      : undefined;
    const headers: Record<string, string> = isBroadcast
      ? { "content-type": "text/plain", ...(options.headers ?? {}) }
      : { accept: "application/json, text/plain", ...(options.headers ?? {}) };
    const response = await fetchFn(targetUrl, {
      method: isBroadcast ? "POST" : "GET",
      headers,
      body,
      signal,
      redirect: "error",
    });
    const text = await readResponseText(response, maxBytes);
    if (!response.ok) {
      throw httpError(text.trim().slice(0, 300) || `Bitcoin Esplora HTTP ${response.status}`, response);
    }
    const trimmed = text.trim();
    if (/^<(?:!doctype|html)\b/i.test(trimmed)) {
      throw httpError("Bitcoin Esplora returned an HTML error page.", response);
    }
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return JSON.parse(trimmed) as unknown;
      } catch {
        throw httpError("Bitcoin Esplora returned malformed JSON.", response);
      }
    }
    return trimmed;
  };

  const callJsonRpc = async (method: string, params: unknown, signal?: AbortSignal): Promise<unknown> => {
    const id = nextId++;
    const response = await fetchFn(options.url, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? [] }),
      signal,
      redirect: "error",
    });
    const text = await readResponseText(response, maxBytes);
    let parsed: Record<string, unknown> | undefined;
    try {
      const value = JSON.parse(text) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
    if (!response.ok || (parsed && parsed.error !== null && parsed.error !== undefined)) {
      const rpcErr = parsed?.error as { message?: unknown; code?: unknown } | undefined;
      const msg = typeof rpcErr?.message === "string"
        ? rpcErr.message
        : text.trim().slice(0, 300) || `Bitcoin JSON-RPC HTTP ${response.status}`;
      const err = httpError(msg, response);
      if (typeof rpcErr?.code === "number") Object.defineProperty(err, "code", { value: rpcErr.code });
      throw err;
    }
    if (!parsed || !Object.hasOwn(parsed, "result")) {
      throw httpError("Bitcoin JSON-RPC returned an invalid response.", response);
    }
    return parsed.result;
  };

  return async (request, callOptions) => {
    try {
      if (request.method.startsWith("/")) {
        return await callEsplora(request.method, request.params, callOptions?.signal);
      }
      if (options.jsonRpcSupported === false) {
        if (request.method === "getblockhash" && Array.isArray(request.params) && request.params[0] === 0) {
          return await callEsplora("/block-height/0", undefined, callOptions?.signal);
        }
        if (request.method === "getblockcount") {
          const tip = await callEsplora("/blocks/tip/height", undefined, callOptions?.signal);
          const height = parseBitcoinHead(tip);
          if (height === null) {
            throw new Error("Bitcoin Esplora /blocks/tip/height returned an invalid block height.");
          }
          return height;
        }
      }
      return await callJsonRpc(request.method, request.params, callOptions?.signal);
    } catch (error) {
      throw redactToError(error, redactionPairs);
    }
  };
}
