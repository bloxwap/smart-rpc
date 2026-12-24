import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { METIS_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const METIS_CHAIN_ID = 1088;
export const METIS_MAINNET_CAIP = "eip155:1088";
export const METIS_NATIVE_CURRENCY = {"name":"Metis","symbol":"METIS","decimals":18} as const;

/** ~12s Andromeda blocks (measured 2026-12-17: 200 blocks in 2,515s). Lag tolerance is one block. */
const METIS_BLOCK_TIME_MS = 12000;

export interface MetisOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Metis mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function metis(options: MetisOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: METIS_CHAIN_ID,
    chainIds: [METIS_MAINNET_CAIP],
    endpoints: options.endpoints ?? METIS_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? METIS_BLOCK_TIME_MS,
  });
}
