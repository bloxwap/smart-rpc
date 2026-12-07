import type { EndpointCall } from "@smart-rpc/core";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

let nextId = 1;

/** JSON-RPC over HTTP. Solana does not use viem. */
export function jsonRpcCaller(
  url: string,
  fetchFn: FetchLike = fetch,
  headers?: Readonly<Record<string, string>>,
  publicUrl?: string | undefined,
): EndpointCall {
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
      });
      const text = await response.text();
      let body: unknown;
      if (text !== "") {
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
      }
      const envelope = isRecord(body) ? body : undefined;
      const jsonRpc = envelope !== undefined && (
        Object.hasOwn(envelope, "result") || Object.hasOwn(envelope, "error") || envelope.jsonrpc !== undefined || envelope.id !== undefined
      );
      if (jsonRpc && (envelope?.jsonrpc !== "2.0" || !sameRpcId(envelope?.id, id))) {
        throw responseError("Solana RPC returned an invalid JSON-RPC response: mismatched id.", response);
      }
      if (!response.ok || (envelope && Object.hasOwn(envelope, "error"))) {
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
      throw publicUrl && publicUrl !== url ? redactError(error, url, publicUrl) : error;
    }
  };
}

const REDACTED_FIELDS = ["url", "message", "details"] as const;

/**
 * Replace a secret endpoint URL with its public label across an error and up to three causes. Returns the error to
 * throw: the original when every field could be rewritten (so an `AbortError`/`TimeoutError` keeps its identity),
 * or a new `Error` with the redacted message and the same name when a field is read-only (a `DOMException`'s
 * `message` getter) and would still leak the secret.
 */
function redactError(error: unknown, secretUrl: string, publicUrl: string): unknown {
  let leaked = false;
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const record = current as Record<string, unknown>;
    for (const field of REDACTED_FIELDS) {
      const value = record[field];
      if (typeof value !== "string" || !value.includes(secretUrl)) continue;
      const redacted = value.replaceAll(secretUrl, publicUrl);
      try {
        record[field] = redacted;
      } catch {
        // Getter-only or non-writable property: checked below.
      }
      if (record[field] !== redacted) leaked = true;
    }
    current = record.cause;
  }
  if (!leaked) return error;
  const top = error as Record<string, unknown>;
  const message = typeof top.message === "string"
    ? top.message.replaceAll(secretUrl, publicUrl)
    : `Solana RPC request to ${publicUrl} failed.`;
  const replacement = new Error(message);
  if (typeof top.name === "string") replacement.name = top.name;
  return replacement;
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
