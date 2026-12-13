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
import { categorizeEvmMethod, compileEvmRequestScope, EVM_CATEGORY_METHODS } from "./scope-evm.js";
import { categorizeSolanaMethod, compileSolanaRequestScope, SOLANA_CATEGORY_METHODS } from "./scope-solana.js";
import { categorizeTronMethod, compileTronRequestScope, TRON_CATEGORY_METHODS } from "./scope-tron.js";

export type {
  EvmRequestCategory,
  RequestCategory,
  RequestScope,
  RequestScopeConfig,
  SolanaRequestCategory,
  TronRequestCategory,
} from "./scope-common.js";
export {
  EVM_CATEGORY_METHODS,
  SOLANA_CATEGORY_METHODS,
  TRON_CATEGORY_METHODS,
  compileEvmRequestScope,
  compileSolanaRequestScope,
  compileTronRequestScope,
  validateRequestScope,
};

/** Classify an EVM, Solana, or Tron RPC method into its {@link RequestCategory}, or undefined if unknown. */
export function categorizeRpcMethod(method: string, protocol: "evm" | "solana" | "tron"): RequestCategory | undefined {
  if (protocol === "solana") return categorizeSolanaMethod(method);
  if (protocol === "tron") return categorizeTronMethod(method);
  return categorizeEvmMethod(method);
}

/**
 * Compile a {@link RequestScope} into a fast predicate.
 * When `identityMethod` is provided (e.g. `eth_chainId` / `getGenesisHash`), it stays permitted under
 * allowlists unless explicitly blocked in `denyMethods`, so chain identity checks continue working.
 */
export function compileRequestScope(
  scope: RequestScope | undefined,
  protocol: "evm" | "solana" | "tron",
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  if (protocol === "solana") return compileSolanaRequestScope(scope, identityMethod);
  if (protocol === "tron") return compileTronRequestScope(scope, identityMethod);
  return compileEvmRequestScope(scope, identityMethod);
}
