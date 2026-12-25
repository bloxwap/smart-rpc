import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { SONEIUM_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const SONEIUM_CHAIN_ID = 1868;
export const SONEIUM_MAINNET_CAIP = "eip155:1868";
export const SONEIUM_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const SONEIUM_BLOCK_TIME_MS = 2000;

export interface SoneiumOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Soneium mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function soneium(options: SoneiumOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: SONEIUM_CHAIN_ID,
    chainIds: [SONEIUM_MAINNET_CAIP],
    endpoints: options.endpoints ?? SONEIUM_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? SONEIUM_BLOCK_TIME_MS,
  });
}
