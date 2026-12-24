import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { RONIN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const RONIN_CHAIN_ID = 2020;
export const RONIN_MAINNET_CAIP = "eip155:2020";
export const RONIN_NATIVE_CURRENCY = {"name":"Ronin","symbol":"RON","decimals":18} as const;

/** 2s DPoS blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const RONIN_BLOCK_TIME_MS = 2000;

export interface RoninOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Ronin mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function ronin(options: RoninOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: RONIN_CHAIN_ID,
    chainIds: [RONIN_MAINNET_CAIP],
    endpoints: options.endpoints ?? RONIN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? RONIN_BLOCK_TIME_MS,
  });
}
