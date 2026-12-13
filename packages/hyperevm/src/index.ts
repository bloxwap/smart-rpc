export {
  HYPEREVM_CHAIN_ID,
  HYPEREVM_MAINNET_CAIP,
  HYPEREVM_NATIVE_CURRENCY,
  HYPEREVM_SAFE_METHODS,
  HYPEREVM_RPC_URL,
  HYPEREVM_TESTNET_CAIP,
  HYPEREVM_TESTNET_CHAIN_ID,
  HYPEREVM_TESTNET_RPC_URL,
  hyperevm,
  type HyperEvmOptions,
  type HyperEvmTransport,
} from "./transport.js";
export {
  HYPEREVM_MAINNET_ENDPOINTS,
  HYPEREVM_MAINNET_REGISTRY,
  HYPEREVM_MAINNET_WEBSOCKET_ENDPOINTS,
  HYPEREVM_OFFICIAL_CAPABILITIES,
  type HyperEvmPublicEndpoint,
  HYPEREVM_TESTNET_ENDPOINTS,
  HYPEREVM_TESTNET_REGISTRY,
  HYPEREVM_TESTNET_WEBSOCKET_ENDPOINTS,
} from "./registry.js";

export { requestLogs, type LogRangeOptions } from "@smart-rpc/ethereum/logs";
export {
  createWebSocketPool,
  type WebSocketPool,
  type WebSocketPoolEndpoint,
  type WebSocketPoolEvent,
  type WebSocketPoolHead,
  type WebSocketPoolOptions,
} from "@smart-rpc/ethereum/ws-pool";
