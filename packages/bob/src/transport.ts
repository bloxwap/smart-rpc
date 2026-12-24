import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { BOB_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const BOB_CHAIN_ID = 60808;
export const BOB_MAINNET_CAIP = "eip155:60808";
export const BOB_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const BOB_BLOCK_TIME_MS = 2000;

export interface BobOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** BOB mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function bob(options: BobOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: BOB_CHAIN_ID,
    chainIds: [BOB_MAINNET_CAIP],
    endpoints: options.endpoints ?? BOB_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? BOB_BLOCK_TIME_MS,
  });
}
