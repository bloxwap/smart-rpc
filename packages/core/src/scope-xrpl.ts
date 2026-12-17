import {
  compileWithCategorizer,
  type RequestCategory,
  type RequestScope,
  type XrplRequestCategory,
} from "./scope-common.js";

/** XRPL JSON-RPC method memberships for each {@link XrplRequestCategory}. */
export const XRPL_CATEGORY_METHODS: Readonly<Record<XrplRequestCategory, readonly string[]>> = {
  state: [
    "account_info",
    "account_lines",
    "account_objects",
    "account_offers",
    "account_currencies",
    "account_channels",
    "account_nfts",
    "gateway_balances",
    "noripple_check",
    "book_offers",
    "amm_info",
    "deposit_authorized",
    "ledger_entry",
    "ledger_data",
    "nft_buy_offers",
    "nft_sell_offers",
    "ripple_path_find",
  ],
  gas: [
    "fee",
  ],
  writes: [
    "submit",
    "submit_multisigned",
  ],
  blocks: [
    "ledger",
    "ledger_closed",
    "ledger_current",
  ],
  transactions: [
    "tx",
    "transaction_entry",
    "account_tx",
  ],
  meta: [
    "server_info",
    "server_state",
    "server_definitions",
    "manifest",
    "ping",
  ],
};

let xrplMethodMap: ReadonlyMap<string, XrplRequestCategory> | undefined;

function getXrplMethodMap(): ReadonlyMap<string, XrplRequestCategory> {
  return (xrplMethodMap ??= new Map(
    Object.entries(XRPL_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as XrplRequestCategory] as const),
    ),
  ));
}

export function categorizeXrplMethod(method: string): RequestCategory | undefined {
  return getXrplMethodMap().get(method);
}

/** Tree-shakeable XRPL-only scope compiler. */
export function compileXrplRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeXrplMethod, identityMethod);
}
