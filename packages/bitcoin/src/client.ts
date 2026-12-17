import type { EndpointCall } from "@smart-rpc/core/types";

import { isEsploraMethod } from "./methods.js";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface BitcoinCallerOptions {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly jsonRpcSupported?: boolean | undefined;
}

let nextId = 1;

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function scrubError(error: unknown, secretUrl: string, publicUrl: string | undefined): Error {
  const err = error instanceof Error ? error : new Error(String(error));
  if (!publicUrl || publicUrl === secretUrl || !err.message.includes(secretUrl)) return err;
  const cleaned = new Error(err.message.replaceAll(secretUrl, publicUrl));
  const status = (err as { status?: unknown }).status;
  if (typeof status === "number") Object.defineProperty(cleaned, "status", { value: status });
  return cleaned;
}

function httpError(message: string, status: number): Error {
  const err = new Error(message);
  Object.defineProperty(err, "status", { value: status });
  return err;
}

/**
 * Dual-protocol Bitcoin caller supporting Bitcoin Core JSON-RPC and Esplora REST APIs.
 * On Esplora-only endpoints (`jsonRpcSupported: false`), `getblockhash(0)` and `getblockcount`
 * map transparently to `/block-height/0` and `/blocks/tip/height` for uniform identity & head checks.
 */
export function bitcoinCaller(options: BitcoinCallerOptions): EndpointCall {
  const fetchFn = options.fetchFn ?? fetch;
  const baseUrl = trimTrailingSlash(options.url);
  const publicUrl = options.publicUrl;
  const jsonHeaders: Record<string, string> = options.headers
    ? { "content-type": "application/json", accept: "application/json", ...options.headers }
    : { "content-type": "application/json", accept: "application/json" };

  const callEsplora = async (path: string, params: unknown, signal?: AbortSignal): Promise<unknown> => {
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
    const response = await fetchFn(`${baseUrl}${path}`, {
      method: isBroadcast ? "POST" : "GET",
      headers,
      body,
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw httpError(text.trim().slice(0, 300) || `Bitcoin Esplora HTTP ${response.status}`, response.status);
    }
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      return JSON.parse(trimmed) as unknown;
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
    });
    const text = await response.text();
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
      const err = httpError(msg, response.status);
      if (typeof rpcErr?.code === "number") Object.defineProperty(err, "code", { value: rpcErr.code });
      throw err;
    }
    if (!parsed || !Object.hasOwn(parsed, "result")) {
      throw httpError("Bitcoin JSON-RPC returned an invalid response.", response.status);
    }
    return parsed.result;
  };

  return async (request, callOptions) => {
    try {
      if (isEsploraMethod(request.method)) {
        return await callEsplora(request.method, request.params, callOptions?.signal);
      }
      if (options.jsonRpcSupported === false) {
        if (request.method === "getblockhash" && Array.isArray(request.params) && request.params[0] === 0) {
          return await callEsplora("/block-height/0", undefined, callOptions?.signal);
        }
        if (request.method === "getblockcount") {
          const tip = await callEsplora("/blocks/tip/height", undefined, callOptions?.signal);
          return Number(tip);
        }
      }
      return await callJsonRpc(request.method, request.params, callOptions?.signal);
    } catch (error) {
      throw scrubError(error, options.url, publicUrl);
    }
  };
}
