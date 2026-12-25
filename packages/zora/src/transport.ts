import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { ZORA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const ZORA_CHAIN_ID = 7777777;
export const ZORA_MAINNET_CAIP = "eip155:7777777";
export const ZORA_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const ZORA_BLOCK_TIME_MS = 2000;

export interface ZoraOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Zora mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function zora(options: ZoraOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: ZORA_CHAIN_ID,
    chainIds: [ZORA_MAINNET_CAIP],
    endpoints: options.endpoints ?? ZORA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? ZORA_BLOCK_TIME_MS,
  });
}
