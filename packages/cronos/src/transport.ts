import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { CRONOS_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const CRONOS_CHAIN_ID = 25;
export const CRONOS_MAINNET_CAIP = "eip155:25";
export const CRONOS_NATIVE_CURRENCY = {"name":"Cronos","symbol":"CRO","decimals":18} as const;

/** ~500ms CometBFT blocks (measured 2026-12-17: 200 blocks in 100s). Lag tolerance is two blocks. */
const CRONOS_BLOCK_TIME_MS = 500;

export interface CronosOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Cronos mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function cronos(options: CronosOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: CRONOS_CHAIN_ID,
    chainIds: [CRONOS_MAINNET_CAIP],
    endpoints: options.endpoints ?? CRONOS_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? CRONOS_BLOCK_TIME_MS,
  });
}
