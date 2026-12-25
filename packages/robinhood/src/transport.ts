import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumEndpoint, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { ROBINHOOD_CHAIN_ID, ROBINHOOD_MAINNET_CAIP, ROBINHOOD_MAINNET_RUNTIME_ENDPOINTS, ROBINHOOD_RPC_URL } from "./registry.js";

/** About 100ms blocks (measured 2026-11-08: 1,000 blocks in 106s). Lag tolerance is about ten blocks, one second. */
const ROBINHOOD_BLOCK_TIME_MS = 100;

export interface RobinhoodOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Robinhood mainnet, with shared EVM routing, identity quarantine, retries and budgets. */
export function robinhood(options: RobinhoodOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: ROBINHOOD_CHAIN_ID,
    chainIds: [ROBINHOOD_MAINNET_CAIP],
    endpoints: (options.endpoints ?? ROBINHOOD_MAINNET_RUNTIME_ENDPOINTS).map(configureEndpoint),
    blockTimeMs: options.blockTimeMs ?? ROBINHOOD_BLOCK_TIME_MS,
  });
}

function configureEndpoint(endpoint: EthereumEndpoint): EthereumEndpoint {
  const config = typeof endpoint === "string" ? { url: endpoint } : endpoint;
  const parsed = new URL(config.url);
  if (/^(?:sequencer|feed|delayed-feed)\.(?:mainnet|testnet)\.chain\.robinhood\.com$/.test(parsed.hostname)) {
    throw new Error("Robinhood sequencer and feed URLs are not general JSON-RPC endpoints. Use a full RPC provider.");
  }
  if (parsed.origin === ROBINHOOD_RPC_URL && parsed.pathname === "/") {
    const defaults = ROBINHOOD_MAINNET_RUNTIME_ENDPOINTS.find(({ url }) => url === ROBINHOOD_RPC_URL)!;
    return { ...defaults, ...config, capabilities: { ...defaults.capabilities, ...config.capabilities } };
  }
  return config;
}
