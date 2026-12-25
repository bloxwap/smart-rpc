import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { MYTHOS_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const MYTHOS_CHAIN_ID = 42018;
export const MYTHOS_MAINNET_CAIP = "eip155:42018";
export const MYTHOS_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 1s rollup blocks (measured 2026-12-17: 200 blocks in 200s). Lag tolerance is one block. */
const MYTHOS_BLOCK_TIME_MS = 1000;

export interface MythosOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Mythos mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function mythos(options: MythosOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: MYTHOS_CHAIN_ID,
    chainIds: [MYTHOS_MAINNET_CAIP],
    endpoints: options.endpoints ?? MYTHOS_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? MYTHOS_BLOCK_TIME_MS,
  });
}
