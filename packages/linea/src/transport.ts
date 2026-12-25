import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { LINEA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const LINEA_CHAIN_ID = 59144;
export const LINEA_MAINNET_CAIP = "eip155:59144";
export const LINEA_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** Nominal 2s block cadence (variable during quiet windows). Lag tolerance is one block. */
const LINEA_BLOCK_TIME_MS = 2_000;

export interface LineaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Linea mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function linea(options: LineaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: LINEA_CHAIN_ID,
    chainIds: [LINEA_MAINNET_CAIP],
    endpoints: options.endpoints ?? LINEA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? LINEA_BLOCK_TIME_MS,
  });
}
