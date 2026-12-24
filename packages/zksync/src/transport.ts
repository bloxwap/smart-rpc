import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { ZKSYNC_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const ZKSYNC_CHAIN_ID = 324;
export const ZKSYNC_MAINNET_CAIP = "eip155:324";
export const ZKSYNC_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** Nominal 1s L2 block cadence (longer during low-activity windows). Lag tolerance is one block. */
const ZKSYNC_BLOCK_TIME_MS = 1_000;

export interface ZksyncOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** zkSync Era mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function zksync(options: ZksyncOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: ZKSYNC_CHAIN_ID,
    chainIds: [ZKSYNC_MAINNET_CAIP],
    endpoints: options.endpoints ?? ZKSYNC_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? ZKSYNC_BLOCK_TIME_MS,
  });
}
