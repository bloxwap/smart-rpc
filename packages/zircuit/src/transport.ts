import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { ZIRCUIT_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const ZIRCUIT_CHAIN_ID = 48900;
export const ZIRCUIT_MAINNET_CAIP = "eip155:48900";
export const ZIRCUIT_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s zk-rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const ZIRCUIT_BLOCK_TIME_MS = 2000;

export interface ZircuitOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Zircuit mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function zircuit(options: ZircuitOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: ZIRCUIT_CHAIN_ID,
    chainIds: [ZIRCUIT_MAINNET_CAIP],
    endpoints: options.endpoints ?? ZIRCUIT_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? ZIRCUIT_BLOCK_TIME_MS,
  });
}
