import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { MODE_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const MODE_CHAIN_ID = 34443;
export const MODE_MAINNET_CAIP = "eip155:34443";
export const MODE_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const MODE_BLOCK_TIME_MS = 2000;

export interface ModeOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Mode mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function mode(options: ModeOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: MODE_CHAIN_ID,
    chainIds: [MODE_MAINNET_CAIP],
    endpoints: options.endpoints ?? MODE_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? MODE_BLOCK_TIME_MS,
  });
}
