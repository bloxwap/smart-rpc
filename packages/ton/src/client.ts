import {
  assertHttpUrl,
  defaultPublicUrl,
  readResponseText,
  redactToError,
  resolveMaxResponseBytes,
  urlRedactionPairs,
} from "@smart-rpc/core/http-util";
import type { EndpointCall } from "@smart-rpc/core/types";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TonCallerOptions {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

let nextId = 1;

function tonError(message: string, response: Response, code?: number): Error {
  const err = new Error(message);
  Object.defineProperty(err, "status", { value: response.status });
  Object.defineProperty(err, "headers", { value: response.headers });
  if (code !== undefined) Object.defineProperty(err, "code", { value: code });
  return err;
}

function normalizeTonParams(params: unknown): Record<string, unknown> {
  if (params && typeof params === "object" && !Array.isArray(params)) return params as Record<string, unknown>;
  if (Array.isArray(params) && params.length === 1 && params[0] && typeof params[0] === "object" && !Array.isArray(params[0])) {
    return params[0] as Record<string, unknown>;
  }
  return {};
}

/** TON HTTP API v2 JSON-RPC caller handling Toncenter `{ ok, result, error, code }` envelopes. */
export function tonCaller(options: TonCallerOptions): EndpointCall {
  assertHttpUrl(options.url, "ton() endpoint url");
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = resolveMaxResponseBytes(options.maxResponseBytes, "ton() maxResponseBytes");
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(options.url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== options.url
    ? urlRedactionPairs(options.url, effectivePublicUrl)
    : [];
  const headers: Record<string, string> = options.headers
    ? { "content-type": "application/json", accept: "application/json", ...options.headers }
    : { "content-type": "application/json", accept: "application/json" };

  return async (request, callOptions) => {
    try {
      const id = String(nextId++);
      const response = await fetchFn(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id,
          jsonrpc: "2.0",
          method: request.method,
          params: normalizeTonParams(request.params),
        }),
        signal: callOptions?.signal,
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
      if (!response.ok || parsed?.ok === false || (parsed && parsed.error !== undefined && parsed.error !== null)) {
        const rpcErr = parsed?.error as string | { message?: unknown; code?: unknown } | undefined;
        const msg = typeof rpcErr === "string"
          ? rpcErr
          : typeof rpcErr?.message === "string"
            ? rpcErr.message
            : typeof parsed?.result === "string"
              ? parsed.result
              : text.trim().slice(0, 300) || `TON JSON-RPC HTTP ${response.status}`;
        const code = typeof rpcErr === "object" && typeof rpcErr?.code === "number"
          ? rpcErr.code
          : typeof parsed?.code === "number"
            ? parsed.code
            : undefined;
        throw tonError(msg, response, code);
      }
      if (!parsed || !Object.hasOwn(parsed, "result")) {
        throw tonError("TON JSON-RPC returned an invalid response.", response);
      }
      return parsed.result;
    } catch (error) {
      throw redactToError(error, redactionPairs);
    }
  };
}
