import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { BOBA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const BOBA_CHAIN_ID = 288;
export const BOBA_MAINNET_CAIP = "eip155:288";
export const BOBA_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s optimistic rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const BOBA_BLOCK_TIME_MS = 2000;

export interface BobaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Boba Network mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function boba(options: BobaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: BOBA_CHAIN_ID,
    chainIds: [BOBA_MAINNET_CAIP],
    endpoints: options.endpoints ?? BOBA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? BOBA_BLOCK_TIME_MS,
  });
}
