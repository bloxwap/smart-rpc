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

export interface XrplCallerOptions {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

function xrplError(message: string, response: Response, code?: number): Error {
  const err = new Error(message);
  Object.defineProperty(err, "status", { value: response.status });
  Object.defineProperty(err, "headers", { value: response.headers });
  if (code !== undefined) Object.defineProperty(err, "code", { value: code });
  return err;
}

function normalizeXrplParams(params: unknown): [Record<string, unknown>] {
  if (Array.isArray(params) && params.length > 0 && params[0] && typeof params[0] === "object" && !Array.isArray(params[0])) {
    return [params[0] as Record<string, unknown>];
  }
  if (params && typeof params === "object" && !Array.isArray(params)) {
    return [params as Record<string, unknown>];
  }
  return [{}];
}

/** XRPL JSON-RPC caller handling rippled `{ result: { status, ... } }` envelopes. */
export function xrplCaller(options: XrplCallerOptions): EndpointCall {
  assertHttpUrl(options.url, "xrpl() endpoint url");
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = resolveMaxResponseBytes(options.maxResponseBytes, "xrpl() maxResponseBytes");
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(options.url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== options.url
    ? urlRedactionPairs(options.url, effectivePublicUrl)
    : [];
  const headers: Record<string, string> = options.headers
    ? { "content-type": "application/json", accept: "application/json", ...options.headers }
    : { "content-type": "application/json", accept: "application/json" };

  return async (request, callOptions) => {
    try {
      const response = await fetchFn(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          method: request.method,
          params: normalizeXrplParams(request.params),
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
      const result = parsed?.result && typeof parsed.result === "object" && !Array.isArray(parsed.result)
        ? (parsed.result as Record<string, unknown>)
        : undefined;
      if (!response.ok || result?.status === "error" || (parsed && parsed.error !== undefined && parsed.error !== null)) {
        const rpcErr = parsed?.error as string | { message?: unknown; code?: unknown } | undefined;
        const msg = typeof result?.error_message === "string"
          ? result.error_message
          : typeof result?.error === "string"
            ? result.error
            : typeof rpcErr === "string"
              ? rpcErr
              : typeof rpcErr?.message === "string"
                ? rpcErr.message
                : text.trim().slice(0, 300) || `XRPL JSON-RPC HTTP ${response.status}`;
        const code = typeof result?.error_code === "number"
          ? result.error_code
          : typeof rpcErr === "object" && typeof rpcErr?.code === "number"
            ? rpcErr.code
            : undefined;
        throw xrplError(msg, response, code);
      }
      if (!result) {
        throw xrplError("XRPL JSON-RPC returned an invalid response.", response);
      }
      return result;
    } catch (error) {
      throw redactToError(error, redactionPairs);
    }
  };
}
