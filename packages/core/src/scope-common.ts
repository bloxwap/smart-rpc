/**
 * Shared types, validation, and scope compiler used by chain-specific scope modules.
 * @module
 */

/** High-level EVM JSON-RPC request categories. */
export type EvmRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "logs"
  | "filters"
  | "meta"
  | "debug"
  | "trace";

/** High-level Solana JSON-RPC request categories. */
export type SolanaRequestCategory =
  | "state"
  | "blocks"
  | "transactions"
  | "writes"
  | "meta";

/** High-level Tron request categories covering both native HTTP API (`/wallet/*`, `/walletsolidity/*`) and `/jsonrpc`. */
export type TronRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "logs"
  | "meta";

/** High-level Bitcoin request categories covering JSON-RPC and Esplora REST paths. */
export type BitcoinRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "meta";

/** High-level TON HTTP API v2 JSON-RPC request categories. */
export type TonRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "meta";

/** High-level XRPL JSON-RPC request categories. */
export type XrplRequestCategory =
  | "state"
  | "gas"
  | "writes"
  | "blocks"
  | "transactions"
  | "meta";

/** Union of EVM, Solana, Tron, Bitcoin, TON, and XRPL request categories, safe to share across multi-chain providers. */
export type RequestCategory =
  | EvmRequestCategory
  | SolanaRequestCategory
  | TronRequestCategory
  | BitcoinRequestCategory
  | TonRequestCategory
  | XrplRequestCategory;

export interface RequestScopeConfig {
  /** Allow only methods in these categories (plus `allowMethods` when set). */
  readonly allow?: readonly RequestCategory[] | undefined;
  /** Block methods in these categories, overriding `allow`. */
  readonly deny?: readonly RequestCategory[] | undefined;
  /** Additional exact JSON-RPC methods to allow. */
  readonly allowMethods?: readonly string[] | undefined;
  /** Exact JSON-RPC methods to block (always wins over `allow` and `allowMethods`). */
  readonly denyMethods?: readonly string[] | undefined;
}

/**
 * Scope down which RPC methods a pool or provider may serve.
 * Pass a category list shorthand (allowlist) or a detailed allow/deny object.
 */
export type RequestScope = readonly RequestCategory[] | RequestScopeConfig;

const ALL_CATEGORIES: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "state",
  "gas",
  "writes",
  "blocks",
  "transactions",
  "logs",
  "filters",
  "meta",
  "debug",
  "trace",
]);

/** Validate a {@link RequestScope} upfront so typos fail at configuration time. */
export function validateRequestScope(scope: RequestScope | undefined, label = "smart-rpc scope"): void {
  if (scope === undefined) return;
  if (typeof scope !== "object" || scope === null) {
    throw new Error(`${label} must be a category array or scope object.`);
  }
  const spec: RequestScopeConfig = Array.isArray(scope) ? { allow: scope } : (scope as RequestScopeConfig);
  for (const field of ["allow", "deny"] as const) {
    const list = spec[field];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      throw new Error(`${label}.${field} must be an array.`);
    }
    for (const category of list) {
      if (!ALL_CATEGORIES.has(category)) {
        throw new Error(`${label}.${field} contains unknown request category "${String(category)}".`);
      }
    }
  }
  for (const field of ["allowMethods", "denyMethods"] as const) {
    const list = spec[field];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) {
      throw new Error(`${label}.${field} must be an array of strings.`);
    }
  }
}

export function compileWithCategorizer(
  scope: RequestScope | undefined,
  categorize: (method: string) => RequestCategory | undefined,
  identityMethod?: string,
  normalize?: (method: string) => string,
): ((method: string) => boolean) | undefined {
  if (scope === undefined) return undefined;
  validateRequestScope(scope);
  const spec: RequestScopeConfig = Array.isArray(scope) ? { allow: scope } : (scope as RequestScopeConfig);
  const norm = normalize ?? ((value: string): string => value);
  const allowCategories = spec.allow ? new Set<string>(spec.allow) : undefined;
  const denyCategories = spec.deny ? new Set<string>(spec.deny) : undefined;
  const allowMethods = spec.allowMethods ? new Set<string>(spec.allowMethods.map(norm)) : undefined;
  const denyMethods = spec.denyMethods ? new Set<string>(spec.denyMethods.map(norm)) : undefined;
  const canonicalIdentity = identityMethod !== undefined ? norm(identityMethod) : undefined;
  const allowlistMode = allowCategories !== undefined || allowMethods !== undefined;

  return (method: string): boolean => {
    const canonical = norm(method);
    if (denyMethods?.has(canonical)) return false;
    if (canonicalIdentity !== undefined && canonical === canonicalIdentity) return true;
    const category = categorize(canonical);
    if (category !== undefined && denyCategories?.has(category)) return false;
    if (!allowlistMode) return true;
    if (allowMethods?.has(canonical)) return true;
    return category !== undefined && allowCategories?.has(category) === true;
  };
}
