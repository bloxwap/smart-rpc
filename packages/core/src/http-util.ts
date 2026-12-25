/**
 * Shared HTTP client security utilities: bounded response reading, redirect blocking,
 * credential-safe public URL derivation, recursive error redaction, and safe path joining.
 * @module
 */

import { toError } from "./error-util.js";

/** Default maximum HTTP response size (16 MiB) before aborting stream read and failing over. */
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

const UTF8_ENCODER = /* @__PURE__ */ new TextEncoder();
const REDACTED_STRING_FIELDS = ["url", "message", "shortMessage", "details", "stack"] as const;
const MAX_REDACT_DEPTH = 6;

export type RedactionPair = readonly [secret: string, replacement: string];

/** Validate that `url` is a syntactically valid `http:` or `https:` URL. */
export function assertHttpUrl(url: string, label = "smart-rpc endpoint url"): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} must be a valid http(s) URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http: or https: protocol.`);
  }
  return parsed;
}

/** Validate an optional `maxResponseBytes` transport option. */
export function resolveMaxResponseBytes(
  value: number | undefined,
  where = "smart-rpc maxResponseBytes",
): number {
  if (value === undefined) return DEFAULT_MAX_RESPONSE_BYTES;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${where} must be a positive safe integer, got ${String(value)}.`);
  }
  return value;
}

/**
 * Read an HTTP response body as UTF-8 text while enforcing a strict maximum decoded byte limit
 * and rejecting HTTP 3xx redirects (defense-in-depth alongside `redirect: "error"`).
 */
export async function readResponseText(
  response: Response,
  maxBytes: number = DEFAULT_MAX_RESPONSE_BYTES,
): Promise<string> {
  const limit = resolveMaxResponseBytes(maxBytes, "readResponseText() maxBytes");
  if ((response.status >= 300 && response.status < 400) || response.type === "opaqueredirect") {
    await response.body?.cancel();
    const error = new Error(`HTTP redirects are not allowed for RPC endpoints (status ${response.status}).`);
    Object.defineProperty(error, "status", { value: response.status });
    throw error;
  }
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && contentLength.trim() !== "") {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > limit) {
      await response.body?.cancel();
      throw new Error(`RPC response exceeded maximum size of ${limit} bytes.`);
    }
  }
  const body = response.body;
  if (!body) {
    const text = await response.text();
    if (UTF8_ENCODER.encode(text).byteLength > limit) {
      throw new Error(`RPC response exceeded maximum size of ${limit} bytes.`);
    }
    return text;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      total += chunk.value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error(`RPC response exceeded maximum size of ${limit} bytes.`);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Derive a redacted public URL when `rawUrl` carries userinfo (`user:pass@`) or query parameters
 * (`?api_key=...`). Returns `undefined` when no automatic redaction is needed.
 */
export function defaultPublicUrl(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username !== "" || parsed.password !== "" || parsed.search !== "") {
      return parsed.origin;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Resolve the public display URL for telemetry, snapshots, and error redaction. */
export function resolvePublicUrl(rawUrl: string, explicitPublicUrl?: string | undefined): string {
  return explicitPublicUrl ?? defaultPublicUrl(rawUrl) ?? rawUrl;
}

/** Drop trailing `/` characters in linear time. */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Build deduplicated `(secret, replacement)` pairs sorted longest-first covering the raw URL,
 * its WHATWG-normalized `href`, its userinfo-stripped `href`, trailing-slash-trimmed forms,
 * and any extra derived URLs (such as `fetchUrl` or `jsonRpcUrl`).
 */
export function urlRedactionPairs(
  secretUrl: string,
  publicUrl: string | undefined,
  extra?: readonly RedactionPair[],
): readonly RedactionPair[] {
  const bySecret = new Map<string, string>();
  const add = (secret: string, replacement: string): void => {
    if (secret === "" || secret === replacement || bySecret.has(secret)) return;
    bySecret.set(secret, replacement);
  };
  const addVariants = (secret: string, replacement: string): void => {
    if (secret === "" || secret === replacement) return;
    add(secret, replacement);
    const trimmed = stripTrailingSlashes(secret);
    if (trimmed !== secret) add(trimmed, replacement);
    try {
      const parsed = new URL(secret);
      add(parsed.href, replacement);
      const trimmedHref = stripTrailingSlashes(parsed.href);
      if (trimmedHref !== parsed.href) add(trimmedHref, replacement);
      if (parsed.username !== "" || parsed.password !== "") {
        const clean = new URL(parsed.href);
        clean.username = "";
        clean.password = "";
        add(clean.href, replacement);
        const trimmedClean = stripTrailingSlashes(clean.href);
        if (trimmedClean !== clean.href) add(trimmedClean, replacement);
      }
    } catch {
      // Non-URL secret strings still scrub via exact replacement above.
    }
  };
  if (extra) {
    for (const [secret, replacement] of extra) addVariants(secret, replacement);
  }
  if (publicUrl !== undefined) addVariants(secretUrl, publicUrl);
  return [...bySecret.entries()].sort(([left], [right]) => right.length - left.length);
}

function scrubString(text: string, pairs: readonly RedactionPair[]): string {
  let result = text;
  for (let i = 0; i < pairs.length; i += 1) {
    const [secret, replacement] = pairs[i]!;
    if (result.includes(secret)) result = result.replaceAll(secret, replacement);
  }
  return result;
}

function containsAnySecret(text: string, pairs: readonly RedactionPair[]): boolean {
  for (let i = 0; i < pairs.length; i += 1) {
    if (text.includes(pairs[i]![0])) return true;
  }
  return false;
}

const READ_ERROR = Symbol("read-error");

function safeRead(record: Record<string, unknown>, key: string): unknown {
  try {
    return record[key];
  } catch {
    return READ_ERROR;
  }
}

function safeHas(record: Record<string, unknown>, key: string): boolean {
  try {
    return key in record;
  } catch {
    return false;
  }
}

function safeKeys(record: Record<string, unknown>): string[] | undefined {
  try {
    return Object.keys(record);
  } catch {
    return undefined;
  }
}

function scrubDataValue(
  value: unknown,
  pairs: readonly RedactionPair[],
  depth: number,
  seen: WeakMap<object, unknown>,
): unknown {
  if (typeof value === "string") return scrubString(value, pairs);
  if (depth >= MAX_REDACT_DEPTH || typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const next: unknown[] = [];
    seen.set(value, next);
    let changed = false;
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      const scrubbed = scrubDataValue(item, pairs, depth + 1, seen);
      if (scrubbed !== item) changed = true;
      next.push(scrubbed);
    }
    if (!changed) {
      seen.set(value, value);
      return value;
    }
    return next;
  }
  const record = value as Record<string, unknown>;
  const keys = safeKeys(record);
  if (!keys) return {};
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  let changed = false;
  for (const key of keys) {
    const original = safeRead(record, key);
    if (original === READ_ERROR) {
      changed = true;
      continue;
    }
    const scrubbed = scrubDataValue(original, pairs, depth + 1, seen);
    if (scrubbed !== original) changed = true;
    Object.defineProperty(copy, key, { value: scrubbed, enumerable: true, writable: true, configurable: true });
  }
  if (!changed) {
    seen.set(value, value);
    return value;
  }
  return copy;
}

function scrubSingleRecord(
  record: Record<string, unknown>,
  pairs: readonly RedactionPair[],
): boolean {
  let leaked = false;
  for (const field of REDACTED_STRING_FIELDS) {
    const value = safeRead(record, field);
    if (value === READ_ERROR) {
      leaked = true;
      continue;
    }
    if (typeof value !== "string" || !containsAnySecret(value, pairs)) continue;
    const redacted = scrubString(value, pairs);
    try {
      record[field] = redacted;
    } catch {
      // Getter-only or non-writable property (e.g. DOMException.message): handled below.
    }
    if (safeRead(record, field) !== redacted) leaked = true;
  }
  const metaMessages = safeRead(record, "metaMessages");
  if (metaMessages === READ_ERROR) {
    leaked = true;
  } else if (Array.isArray(metaMessages)) {
    let changed = false;
    const scrubbedMeta = metaMessages.map((entry: unknown) => {
      if (typeof entry !== "string") return entry;
      const redacted = scrubString(entry, pairs);
      if (redacted !== entry) changed = true;
      return redacted;
    });
    if (changed) {
      try {
        record.metaMessages = scrubbedMeta;
      } catch {
        leaked = true;
      }
      if (safeRead(record, "metaMessages") !== scrubbedMeta) leaked = true;
    }
  }
  if (safeHas(record, "data")) {
    const data = safeRead(record, "data");
    if (data === READ_ERROR) {
      leaked = true;
    } else if (data !== undefined) {
      const scrubbedData = scrubDataValue(data, pairs, 0, new WeakMap());
      if (scrubbedData !== data) {
        try {
          record.data = scrubbedData;
        } catch {
          leaked = true;
        }
        if (safeRead(record, "data") !== scrubbedData) leaked = true;
      }
    }
  }
  return leaked;
}

function buildRedactedReplacement(
  record: Record<string, unknown>,
  pairs: readonly RedactionPair[],
  fallbackMessage: string,
): Error {
  const message = safeRead(record, "message");
  const rawMessage = typeof message === "string" ? scrubString(message, pairs) : fallbackMessage;
  const replacement = new Error(rawMessage);
  const name = safeRead(record, "name");
  if (typeof name === "string") replacement.name = name;
  const status = safeRead(record, "status");
  if (typeof status === "number") Object.defineProperty(replacement, "status", { value: status });
  const code = safeRead(record, "code");
  if (typeof code === "number") Object.defineProperty(replacement, "code", { value: code });
  const headers = safeRead(record, "headers");
  if (headers instanceof Headers) Object.defineProperty(replacement, "headers", { configurable: true, value: headers });
  const shortMessage = safeRead(record, "shortMessage");
  if (typeof shortMessage === "string") {
    Object.defineProperty(replacement, "shortMessage", { value: scrubString(shortMessage, pairs), enumerable: true, writable: true, configurable: true });
  }
  const details = safeRead(record, "details");
  if (typeof details === "string") {
    Object.defineProperty(replacement, "details", { value: scrubString(details, pairs), enumerable: true, writable: true, configurable: true });
  }
  const url = safeRead(record, "url");
  if (typeof url === "string") {
    Object.defineProperty(replacement, "url", { value: scrubString(url, pairs), enumerable: true, writable: true, configurable: true });
  }
  const metaMessages = safeRead(record, "metaMessages");
  if (Array.isArray(metaMessages)) {
    const meta = metaMessages.map((entry: unknown) =>
      typeof entry === "string" ? scrubString(entry, pairs) : entry,
    );
    Object.defineProperty(replacement, "metaMessages", { value: meta, enumerable: true, writable: true, configurable: true });
  }
  if (safeHas(record, "data")) {
    const data = safeRead(record, "data");
    if (data !== undefined && data !== READ_ERROR) {
      Object.defineProperty(replacement, "data", { value: scrubDataValue(data, pairs, 0, new WeakMap()), writable: true, configurable: true });
    }
  }
  const stack = safeRead(record, "stack");
  if (typeof stack === "string") {
    replacement.stack = scrubString(stack, pairs);
  }
  return replacement;
}

/**
 * Recursively scrub secret URLs across an error and its `cause` chain (`url`, `message`,
 * `shortMessage`, `details`, `stack`, `metaMessages`, and string values inside `data`).
 * Preserves the original error instance when all properties are writable, or returns a clean
 * replacement `Error` when a property is read-only (such as `DOMException.message`).
 */
export function redactError(
  error: unknown,
  pairs: readonly RedactionPair[],
  fallbackMessage = "RPC request failed.",
): unknown {
  if (pairs.length === 0) return error;
  if (typeof error === "string") return scrubString(error, pairs);
  if (typeof error !== "object" || error === null) return error;
  let leaked = false;
  let current: unknown = error;
  const seen = new WeakSet<object>();
  for (let depth = 0; depth < MAX_REDACT_DEPTH && typeof current === "object" && current !== null; depth += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (scrubSingleRecord(record, pairs)) leaked = true;
    const nextCause = safeRead(record, "cause");
    if (nextCause === READ_ERROR) {
      leaked = true;
      break;
    }
    current = nextCause;
  }
  if (!leaked) return error;
  return buildRedactedReplacement(error as Record<string, unknown>, pairs, fallbackMessage);
}

/** Convert an unknown thrown value into a redacted `Error`. */
export function redactToError(error: unknown, pairs: readonly RedactionPair[]): Error {
  return toError(redactError(error, pairs));
}

/** Canonical credential fingerprint key for `PoolShareScope` isolation. */
export function credentialKey(
  headers: Readonly<Record<string, string>> | undefined,
  secretUrl?: string | undefined,
): string | undefined {
  const entries = headers
    ? Object.entries(headers)
        .map(([name, value]) => [name.toLowerCase(), value] as const)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    : [];
  if (entries.length === 0 && secretUrl === undefined) return undefined;
  return secretUrl === undefined ? JSON.stringify(entries) : JSON.stringify([entries, secretUrl]);
}

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;

/** Stable per-process identity token for functions/objects included in `policy.shareId`. */
export function objectIdentity(value: object | undefined): string {
  if (!value) return "";
  let id = objectIds.get(value);
  if (id === undefined) {
    id = nextObjectId;
    nextObjectId += 1;
    objectIds.set(value, id);
  }
  return String(id);
}

/**
 * Join a validated relative or root-relative subpath onto `baseUrl`, verifying via `new URL`
 * that the resolved target keeps the exact same origin and remains strictly beneath `baseUrl`'s pathname.
 */
export function joinSafeSubpath(baseUrl: string, subpath: string): string {
  const base = new URL(baseUrl);
  const normalizedSubpath = subpath.startsWith("/") ? subpath.slice(1) : subpath;
  if (
    normalizedSubpath === "" ||
    /[?#\\%\u0000-\u001f\u007f]/.test(normalizedSubpath) ||
    normalizedSubpath.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid RPC subpath.");
  }
  const basePath = `${stripTrailingSlashes(base.pathname)}/`;
  const resolved = new URL(base.href);
  resolved.pathname = `${basePath}${normalizedSubpath}`;
  if (
    resolved.origin !== base.origin ||
    !resolved.pathname.startsWith(basePath) ||
    resolved.search !== base.search ||
    resolved.hash !== ""
  ) {
    throw new Error("Invalid RPC subpath.");
  }
  return resolved.href;
}
