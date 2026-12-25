import type { EndpointCall } from "@smart-rpc/core";
import {
  assertHttpUrl,
  defaultPublicUrl,
  readResponseText,
  redactError,
  resolveMaxResponseBytes,
  urlRedactionPairs,
} from "@smart-rpc/core/http-util";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

let nextId = 1;

/** JSON-RPC over HTTP. Solana does not use viem. */
export function jsonRpcCaller(
  url: string,
  fetchFn: FetchLike = fetch,
  headers?: Readonly<Record<string, string>>,
  publicUrl?: string | undefined,
  maxResponseBytes?: number | undefined,
): EndpointCall {
  assertHttpUrl(url, "solana() endpoint url");
  const maxBytes = resolveMaxResponseBytes(maxResponseBytes, "solana() maxResponseBytes");
  const effectivePublicUrl = publicUrl ?? defaultPublicUrl(url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== url
    ? urlRedactionPairs(url, effectivePublicUrl)
    : [];
  const baseHeaders: Record<string, string> = headers
    ? { "content-type": "application/json", ...headers }
    : { "content-type": "application/json" };
  return async (request, options) => {
    const id = nextId++;
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: request.method,
          params: request.params ?? [],
        }),
        signal: options?.signal,
        redirect: "error",
      });
      const text = await readResponseText(response, maxBytes);
      let body: unknown;
      if (text !== "") {
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
      }
      const envelope = isRecord(body) ? body : undefined;
      const hasError = envelope !== undefined && (
        (envelope.error !== null && envelope.error !== undefined) ||
        (Object.hasOwn(envelope, "error") && !Object.hasOwn(envelope, "result"))
      );
      const jsonRpc = envelope !== undefined && (
        Object.hasOwn(envelope, "result") || Object.hasOwn(envelope, "error") || envelope.jsonrpc !== undefined || envelope.id !== undefined
      );
      const idValid = sameRpcId(envelope?.id, id) || (hasError && envelope?.id === null);
      if (jsonRpc && (envelope?.jsonrpc !== "2.0" || !idValid)) {
        throw responseError("Solana RPC returned an invalid JSON-RPC response: mismatched id.", response);
      }
      if (!response.ok || hasError) {
        const rpcError = isRecord(envelope?.error) ? envelope.error : undefined;
        const message = typeof rpcError?.message === "string"
          ? rpcError.message
          : !response.ok
            ? `Solana RPC HTTP ${response.status}`
            : "Solana RPC returned an invalid JSON-RPC error.";
        const error = responseError(message, response);
        if (typeof rpcError?.code === "number") {
          Object.defineProperty(error, "code", { value: rpcError.code });
        }
        if (rpcError && Object.hasOwn(rpcError, "data")) {
          Object.defineProperty(error, "data", { value: rpcError.data });
        }
        if (!rpcError) {
          // A gateway's own error body (plain text, or JSON without the JSON-RPC envelope) says why: a rate limit,
          // or a request this endpoint will not serve. Keep it so routing can tell the two apart.
          const reason = envelope && typeof envelope.message === "string" ? envelope.message : text.trim().slice(0, 500);
          if (reason !== "") Object.defineProperty(error, "details", { value: reason, configurable: true, writable: true });
        }
        throw error;
      }
      // A proxy's HTTP 200 page must fail over, not become a cached undefined result.
      // Null, false, zero, and empty strings are valid JSON-RPC results.
      if (!envelope || !Object.hasOwn(envelope, "result")) {
        throw responseError("Solana RPC returned an invalid JSON-RPC response: missing result.", response);
      }
      return envelope.result;
    } catch (error) {
      throw redactionPairs.length > 0
        ? redactError(error, redactionPairs, `Solana RPC request to ${effectivePublicUrl} failed.`)
        : error;
    }
  };
}

function sameRpcId(received: unknown, sent: number): boolean {
  return received === sent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseError(message: string, response: Response): Error {
  const error = new Error(message);
  Object.defineProperty(error, "headers", { value: response.headers });
  Object.defineProperty(error, "status", { value: response.status });
  return error;
}
