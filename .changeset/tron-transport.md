---
"@bloxwap/smart-rpc": minor
---

Add Tron support at `@bloxwap/smart-rpc/tron`. `tron()` routes Tron's native FullNode / SolidityNode HTTP API (`/wallet/*`, `/walletsolidity/*`) for reads and broadcasts, and its EVM-compatible JSON-RPC (`/jsonrpc`, `eth_*`), through one pool on mainnet, Shasta, or Nile, registered under CAIP-2 ids such as `tron:mainnet` and `tron:0x2b6653dc`. `createProviders()` expands TronGrid, Alchemy, and Dwellir keys to Tron endpoints, and request scoping gains `TRON_CATEGORY_METHODS` / `TronRequestCategory`.
