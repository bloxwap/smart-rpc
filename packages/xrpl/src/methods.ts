import type { CacheKind, CachePolicy } from "@smart-rpc/core/cache";
import { nonNegativeHead } from "@smart-rpc/core/quantity";

const SAFE_XRPL_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "server_info",
  "server_state",
  "server_definitions",
  "manifest",
  "ping",
  "ledger",
  "ledger_closed",
  "ledger_current",
  "ledger_data",
  "ledger_entry",
  "account_info",
  "account_lines",
  "account_objects",
  "account_offers",
  "account_tx",
  "account_currencies",
  "account_channels",
  "account_nfts",
  "gateway_balances",
  "noripple_check",
  "book_offers",
  "amm_info",
  "deposit_authorized",
  "nft_buy_offers",
  "nft_sell_offers",
  "tx",
  "transaction_entry",
  "fee",
  "ripple_path_find",
]);

const UNSAFE_XRPL_PATTERN = /submit|sign|wallet|stop|connect|peer|feature|validation/i;

const HEAD_SENSITIVE_XRPL: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "ledger_closed",
  "ledger_current",
  "account_info",
  "account_lines",
  "account_objects",
  "account_offers",
  "account_tx",
  "book_offers",
  "amm_info",
  "fee",
  "ripple_path_find",
]);

const IMMUTABLE_XRPL: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "tx",
  "transaction_entry",
  "server_definitions",
]);

const FRESH_XRPL: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "server_info",
  "ledger_closed",
  "account_info",
  "account_lines",
  "account_objects",
  "account_offers",
  "book_offers",
  "amm_info",
  "fee",
]);

export function compileSafeXrplMethod(
  extraNonSafe: readonly string[] = [],
  extraSafe: readonly string[] = [],
): (method: string) => boolean {
  const denied = new Set(extraNonSafe);
  const promoted = new Set(extraSafe.filter((m) => !UNSAFE_XRPL_PATTERN.test(m)));
  return (method: string): boolean => !denied.has(method) && (SAFE_XRPL_METHODS.has(method) || promoted.has(method));
}

export function isXrplRebroadcast(method: string): boolean {
  return method === "submit" || method === "submit_multisigned";
}

export function isXrplAlreadyKnown(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /tefALREADY|tefPAST_SEQ|terQUEUED/i.test(message);
}

export function isXrplRateLimit(error: unknown): boolean {
  if (typeof error === "object" && error !== null && (error as { status?: unknown }).status === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /slowDown|tooBusy|rate.?limit|too many requests|429/i.test(message);
}

export function isHeadSensitiveXrplMethod(method: string): boolean {
  return HEAD_SENSITIVE_XRPL.has(method);
}

export function parseXrplLedgerIndex(result: unknown): number | null {
  if (!result || typeof result !== "object") return null;
  const record = result as { ledger_index?: unknown; info?: { validated_ledger?: { seq?: unknown } } };
  if (typeof record.ledger_index === "number") return nonNegativeHead(record.ledger_index);
  if (typeof record.info?.validated_ledger?.seq === "number") return nonNegativeHead(record.info.validated_ledger.seq);
  return null;
}

export function parseXrplNetworkId(result: unknown): number | null {
  if (!result || typeof result !== "object") return null;
  const info = (result as { info?: { network_id?: unknown; validated_ledger?: { seq?: unknown } } }).info;
  if (!info || typeof info.validated_ledger?.seq !== "number" || nonNegativeHead(info.validated_ledger.seq) === null) return null;
  // Rippled omits network_id on Mainnet (0) and includes an integer on Testnet (1) / sidechains.
  if (info.network_id === undefined) return 0;
  return typeof info.network_id === "number" && Number.isSafeInteger(info.network_id) && info.network_id >= 0
    ? info.network_id
    : null;
}

export function xrplCachePolicy(): CachePolicy {
  return {
    classify(method: string): CacheKind | false {
      if (IMMUTABLE_XRPL.has(method)) return "immutable";
      if (FRESH_XRPL.has(method)) return "fresh";
      return false;
    },
  };
}
