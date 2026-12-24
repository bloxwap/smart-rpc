import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { MANTA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const MANTA_CHAIN_ID = 169;
export const MANTA_MAINNET_CAIP = "eip155:169";
export const MANTA_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 10s Manta Pacific blocks (measured 2026-12-17: 200 blocks in 2,000s). Lag tolerance is one block. */
const MANTA_BLOCK_TIME_MS = 10000;

export interface MantaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Manta Pacific mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function manta(options: MantaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: MANTA_CHAIN_ID,
    chainIds: [MANTA_MAINNET_CAIP],
    endpoints: options.endpoints ?? MANTA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? MANTA_BLOCK_TIME_MS,
  });
}
