import {
  assertHttpUrl,
  defaultPublicUrl,
  joinSafeSubpath,
  readResponseText,
  redactError,
  resolveMaxResponseBytes,
  urlRedactionPairs,
} from "@smart-rpc/core/http-util";
import { toHexQuantity } from "@smart-rpc/core/quantity";
import type { EndpointCall } from "@smart-rpc/core/types";

import { isMalformedTronHttpMethod, isTronHttpMethod, normalizeTronMethod, parseTronHead } from "./methods.js";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TronCallerOptions {
  readonly url: string;
  readonly jsonRpcUrl?: string | undefined;
  readonly publicUrl?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly jsonRpcSupported?: boolean | undefined;
}

let nextId = 1;

/** Resolve the JSON-RPC endpoint URL for a Tron provider base URL. */
export function resolveJsonRpcUrl(baseUrl: string, explicit?: string): string {
  if (explicit !== undefined) {
    assertHttpUrl(explicit, "tron() jsonRpcUrl");
    return explicit;
  }
  const parsed = assertHttpUrl(baseUrl, "tron() endpoint url");
  if (parsed.search !== "" || /\/jsonrpc\/?$/i.test(parsed.pathname)) return baseUrl;
  parsed.pathname = `${trimTrailingSlashes(parsed.pathname)}/jsonrpc`;
  parsed.hash = "";
  return parsed.href;
}

/** Resolve a validated native Tron FullNode / SolidityNode HTTP path against a provider base URL. */
export function resolveHttpApiUrl(baseUrl: string, normalizedMethod: string): string {
  if (!isTronHttpMethod(normalizedMethod)) {
    throw new Error("Invalid Tron HTTP API method path.");
  }
  return joinSafeSubpath(normalizeHttpApiBase(baseUrl), normalizeTronMethod(normalizedMethod));
}

function normalizeHttpApiBase(baseUrl: string): string {
  const parsed = assertHttpUrl(baseUrl, "tron() endpoint url");
  let path = trimTrailingSlashes(parsed.pathname);
  if (path.toLowerCase().endsWith("/jsonrpc")) path = trimTrailingSlashes(path.slice(0, -"/jsonrpc".length));
  parsed.pathname = path || "/";
  parsed.hash = "";
  return parsed.href;
}

const UTF8_DECODER = /* @__PURE__ */ new TextDecoder("utf-8", { fatal: false });

/** Drop trailing `/` characters with a linear scan; a `/\/+$/` replace backtracks on long runs of slashes. */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Dual-protocol Tron caller.
 *
 * - Native HTTP API methods (`wallet/*`, `walletsolidity/*`) POST JSON payloads to `<baseUrl>/<path>`.
 * - EVM-compatible JSON-RPC methods (`eth_*`, `net_*`, `web3_*`) POST JSON-RPC 2.0 envelopes to `<jsonRpcUrl>`.
 * - On HTTP-only FullNodes (`jsonRpcSupported: false`), `eth_chainId` and `eth_blockNumber` transparently use
 *   `/wallet/getblockbynum` (`num: 0`, last 4 bytes of `blockID`) and `/wallet/getnowblock` so identity quarantine
 *   and head-lag tracking work uniformly across every Tron endpoint.
 */
export function tronCaller(options: TronCallerOptions): EndpointCall {
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = resolveMaxResponseBytes(options.maxResponseBytes, "tron() maxResponseBytes");
  const httpApiBase = normalizeHttpApiBase(options.url);
  const jsonRpcUrl = resolveJsonRpcUrl(options.url, options.jsonRpcUrl);
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(options.url);
  let publicJsonRpcUrl: string | undefined;
  if (effectivePublicUrl !== undefined && effectivePublicUrl !== options.url) {
    try {
      publicJsonRpcUrl = resolveJsonRpcUrl(effectivePublicUrl);
    } catch {
      publicJsonRpcUrl = effectivePublicUrl;
    }
  }
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== options.url
    ? urlRedactionPairs(options.url, effectivePublicUrl, [
        ...(publicJsonRpcUrl !== undefined && publicJsonRpcUrl !== jsonRpcUrl
          ? [[jsonRpcUrl, publicJsonRpcUrl] as const]
          : []),
        [httpApiBase, effectivePublicUrl],
      ])
    : [];
  const baseHeaders: Record<string, string> = options.headers
    ? { "content-type": "application/json", accept: "application/json", ...options.headers }
    : { "content-type": "application/json", accept: "application/json" };

  const postHttpApi = async (
    normalizedMethod: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const targetUrl = resolveHttpApiUrl(httpApiBase, normalizedMethod);
    const response = await fetchFn(targetUrl, {
      method: "POST",
      headers: baseHeaders,
      body: JSON.stringify(payload),
      signal,
      redirect: "error",
    });
    const text = await readResponseText(response, maxBytes);
    const parsed = parseJson(text);
    const body = isRecord(parsed) ? parsed : undefined;
    if (!response.ok) {
      const reason = typeof body?.Error === "string"
        ? body.Error
        : typeof body?.message === "string"
          ? body.message
          : text.trim().slice(0, 500);
      const message = reason !== "" ? reason : `Tron HTTP API ${response.status}`;
      throw tronResponseError(message, response, reason);
    }
    if (body && typeof body.Error === "string") {
      throw tronResponseError(body.Error, response, body.Error);
    }
    if (body && body.result === false && typeof body.code === "string") {
      const decoded = typeof body.message === "string" ? decodeTronMessage(body.message) : "";
      const message = decoded !== "" ? `${body.code}: ${decoded}` : body.code;
      const error = tronResponseError(message, response, message);
      Object.defineProperty(error, "tronCode", { value: body.code });
      throw error;
    }
    if (parsed === undefined) {
      throw tronResponseError("Tron HTTP API returned a non-JSON response.", response, text.trim().slice(0, 500));
    }
    return parsed;
  };

  const postJsonRpc = async (
    method: string,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const id = nextId++;
    const response = await fetchFn(jsonRpcUrl, {
      method: "POST",
      headers: baseHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? [] }),
      signal,
      redirect: "error",
    });
    const text = await readResponseText(response, maxBytes);
    const parsed = parseJson(text);
    const envelope = isRecord(parsed) ? parsed : undefined;
    const hasError = envelope !== undefined && (
      (envelope.error !== null && envelope.error !== undefined) ||
      (Object.hasOwn(envelope, "error") && !Object.hasOwn(envelope, "result"))
    );
    const isEnvelope = envelope !== undefined && (
      Object.hasOwn(envelope, "result") ||
      Object.hasOwn(envelope, "error") ||
      envelope.jsonrpc !== undefined ||
      envelope.id !== undefined
    );
    const idValid = envelope?.id === id || (hasError && envelope?.id === null);
    if (isEnvelope && (envelope.jsonrpc !== "2.0" || !idValid)) {
      throw tronResponseError("Tron JSON-RPC returned an invalid response: mismatched id.", response, "");
    }
    if (!response.ok || hasError) {
      const rpcError = isRecord(envelope?.error) ? envelope.error : undefined;
      const fallback = typeof envelope?.Error === "string"
        ? envelope.Error
        : typeof envelope?.message === "string"
          ? envelope.message
          : text.trim().slice(0, 500);
      const message = typeof rpcError?.message === "string"
        ? rpcError.message
        : fallback !== ""
          ? fallback
          : `Tron JSON-RPC HTTP ${response.status}`;
      const error = tronResponseError(message, response, fallback);
      if (typeof rpcError?.code === "number") Object.defineProperty(error, "code", { value: rpcError.code });
      if (rpcError && Object.hasOwn(rpcError, "data")) Object.defineProperty(error, "data", { value: rpcError.data });
      throw error;
    }
    if (!envelope || !Object.hasOwn(envelope, "result")) {
      throw tronResponseError("Tron JSON-RPC returned an invalid response: missing result.", response, "");
    }
    return envelope.result;
  };

  return async (request, callOptions) => {
    try {
      if (isMalformedTronHttpMethod(request.method)) {
        throw new Error("Invalid Tron HTTP API method path.");
      }
      if (isTronHttpMethod(request.method)) {
        const normalized = normalizeTronMethod(request.method);
        const payload = httpPayload(request.params);
        return await postHttpApi(normalized, payload, callOptions?.signal);
      }
      if (options.jsonRpcSupported === false) {
        if (request.method === "eth_chainId") {
          const genesis = await postHttpApi("wallet/getblockbynum", { num: 0 }, callOptions?.signal);
          const blockId = isRecord(genesis) && typeof genesis.blockID === "string" ? genesis.blockID : "";
          if (!/^[\da-f]{8,}$/i.test(blockId)) {
            throw new Error("Tron HTTP API genesis block is missing a valid blockID.");
          }
          return `0x${blockId.slice(-8).toLowerCase()}`;
        }
        if (request.method === "eth_blockNumber") {
          const block = await postHttpApi("wallet/getnowblock", {}, callOptions?.signal);
          const height = parseTronHead(block);
          if (height === null) throw new Error("Tron HTTP API getnowblock is missing a block number.");
          return toHexQuantity(height);
        }
      }
      return await postJsonRpc(request.method, request.params, callOptions?.signal);
    } catch (error) {
      throw redactionPairs.length > 0 ? redactError(error, redactionPairs) : error;
    }
  };
}

/** Decode hex-encoded Tron error messages (e.g. `447570...` -> ASCII) when valid UTF-8 printable text. */
export function decodeTronMessage(value: string): string {
  if (value.length === 0 || value.length % 2 !== 0 || !/^[\da-f]+$/i.test(value)) return value;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  const decoded = UTF8_DECODER.decode(bytes);
  return /^[\x20-\x7e\r\n\t]+$/.test(decoded) ? decoded : value;
}

function httpPayload(params: unknown): Record<string, unknown> {
  if (isRecord(params)) return params;
  if (Array.isArray(params) && params.length === 1 && isRecord(params[0])) return params[0];
  return {};
}

function parseJson(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function tronResponseError(message: string, response: Response, reason: string): Error {
  const error = new Error(message);
  const headers = withSuspensionRetryAfter(response.headers, message);
  Object.defineProperty(error, "headers", { value: headers });
  Object.defineProperty(error, "status", { value: response.status });
  if (reason !== "") Object.defineProperty(error, "details", { value: reason, configurable: true, writable: true });
  return error;
}

/** Convert TronGrid's `"suspended for N s"` message into a `Retry-After` header when absent. */
function withSuspensionRetryAfter(headers: Headers, message: string): Headers {
  if (headers.get("retry-after")) return headers;
  const match = /suspended for\s+(\d+)\s*s/i.exec(message);
  if (!match) return headers;
  const copy = new Headers(headers);
  copy.set("retry-after", match[1]!);
  return copy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
