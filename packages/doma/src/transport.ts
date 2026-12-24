import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { DOMA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const DOMA_CHAIN_ID = 97477;
export const DOMA_MAINNET_CAIP = "eip155:97477";
export const DOMA_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const DOMA_BLOCK_TIME_MS = 2000;

export interface DomaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Doma mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function doma(options: DomaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: DOMA_CHAIN_ID,
    chainIds: [DOMA_MAINNET_CAIP],
    endpoints: options.endpoints ?? DOMA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? DOMA_BLOCK_TIME_MS,
  });
}
