/**
 * Request-type scoping for pools and keyed providers.
 *
 * Allows WebSocket-first apps and metered keyed providers to restrict HTTP RPC traffic
 * to only the request categories or exact methods that matter (for example `["state", "gas", "writes"]`
 * when a WebSocket already streams `newHeads` and `logs`).
 * @module
 */

import {
  type RequestCategory,
  type RequestScope,
  validateRequestScope,
} from "./scope-common.js";
import { categorizeBitcoinMethod, compileBitcoinRequestScope, BITCOIN_CATEGORY_METHODS } from "./scope-bitcoin.js";
import { categorizeEvmMethod, compileEvmRequestScope, EVM_CATEGORY_METHODS } from "./scope-evm.js";
import { categorizeSolanaMethod, compileSolanaRequestScope, SOLANA_CATEGORY_METHODS } from "./scope-solana.js";
import { categorizeTonMethod, compileTonRequestScope, TON_CATEGORY_METHODS } from "./scope-ton.js";
import { categorizeTronMethod, compileTronRequestScope, TRON_CATEGORY_METHODS } from "./scope-tron.js";
import { categorizeXrplMethod, compileXrplRequestScope, XRPL_CATEGORY_METHODS } from "./scope-xrpl.js";

export type {
  BitcoinRequestCategory,
  EvmRequestCategory,
  RequestCategory,
  RequestScope,
  RequestScopeConfig,
  SolanaRequestCategory,
  TonRequestCategory,
  TronRequestCategory,
  XrplRequestCategory,
} from "./scope-common.js";
export {
  BITCOIN_CATEGORY_METHODS,
  EVM_CATEGORY_METHODS,
  SOLANA_CATEGORY_METHODS,
  TON_CATEGORY_METHODS,
  TRON_CATEGORY_METHODS,
  XRPL_CATEGORY_METHODS,
  compileBitcoinRequestScope,
  compileEvmRequestScope,
  compileSolanaRequestScope,
  compileTonRequestScope,
  compileTronRequestScope,
  compileXrplRequestScope,
  validateRequestScope,
};

export type ScopeProtocol = "evm" | "solana" | "tron" | "bitcoin" | "ton" | "xrpl";

/** Classify an EVM, Solana, Tron, Bitcoin, TON, or XRPL RPC method into its {@link RequestCategory}, or undefined if unknown. */
export function categorizeRpcMethod(method: string, protocol: ScopeProtocol): RequestCategory | undefined {
  if (typeof method !== "string") return undefined;
  if (protocol === "solana") return categorizeSolanaMethod(method);
  if (protocol === "tron") return categorizeTronMethod(method);
  if (protocol === "bitcoin") return categorizeBitcoinMethod(method);
  if (protocol === "ton") return categorizeTonMethod(method);
  if (protocol === "xrpl") return categorizeXrplMethod(method);
  return categorizeEvmMethod(method);
}

/**
 * Compile a {@link RequestScope} into a fast predicate.
 * When `identityMethod` is provided (e.g. `eth_chainId` / `getGenesisHash`), it stays permitted under
 * allowlists unless explicitly blocked in `denyMethods`, so chain identity checks continue working.
 */
export function compileRequestScope(
  scope: RequestScope | undefined,
  protocol: ScopeProtocol,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  if (protocol === "solana") return compileSolanaRequestScope(scope, identityMethod);
  if (protocol === "tron") return compileTronRequestScope(scope, identityMethod);
  if (protocol === "bitcoin") return compileBitcoinRequestScope(scope, identityMethod);
  if (protocol === "ton") return compileTonRequestScope(scope, identityMethod);
  if (protocol === "xrpl") return compileXrplRequestScope(scope, identityMethod);
  return compileEvmRequestScope(scope, identityMethod);
}
