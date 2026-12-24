---
title: Tron
description: "Tron transport (tron:0x2b6653dc) routing native FullNode HTTP APIs and EVM JSON-RPC endpoints through one pool."
---

`tron()` routes both Tron's **native FullNode / SolidityNode HTTP API** (`/wallet/*`, `/walletsolidity/*`) for reads and transaction broadcasting **and** Tron's **EVM-compatible JSON-RPC** (`/jsonrpc`, `eth_*`) through one `@smart-rpc/core` pool.

```ts
import { createProviders, createSmartRpc } from "@bloxwap/smart-rpc";
import { tron } from "@bloxwap/smart-rpc/tron";

const providers = createProviders({
  trongrid: process.env.TRONGRID_API_KEY,
  alchemy: process.env.ALCHEMY_API_KEY,
  dwellir: process.env.DWELLIR_API_KEY,
});

const rpc = createSmartRpc({
  transports: [tron({ providers })],
});

// Native Tron HTTP API (full reads & broadcasts)
const nowBlock = await rpc.request({
  chainId: "tron:mainnet",
  method: "wallet/getnowblock",
});

// EVM-compatible JSON-RPC (/jsonrpc)
const balanceHex = await rpc.request({
  chainId: "tron:0x2b6653dc",
  method: "eth_getBalance",
  params: ["0x0000000000000000000000000000000000000000", "latest"],
});
```

## Networks and CAIP-2 IDs

Pass `network: "mainnet" | "shasta" | "nile"` (default `"mainnet"`). Each network registers its CASA hex CAIP-2 ID, human-readable alias, and decimal alias:

| Network | Chain ID (`eth_chainId`) | Registered CAIP-2 IDs |
| --- | --- | --- |
| Mainnet | `0x2b6653dc` (`728126428`) | `tron:0x2b6653dc`, `tron:mainnet`, `tron:728126428` |
| Shasta | `0x94a9059e` (`2494104990`) | `tron:0x94a9059e`, `tron:shasta`, `tron:2494104990` |
| Nile | `0xcd8690dc` (`3448148188`) | `tron:0xcd8690dc`, `tron:nile`, `tron:3448148188` |

Blocks arrive every 3 seconds (`blockTimeMs: 3000`, default `headLag.maxLag: 1`). Native TRX has 6 decimals (`1 TRX = 1,000,000 SUN`).

## Native HTTP API vs `/jsonrpc` routing

Endpoints declare `capabilities.httpApi` and `capabilities.jsonRpc` (both default `true`):

- **PublicNode, TronGrid, Pocket Network, Alchemy, and Dwellir** serve both native `/wallet/*` + `/walletsolidity/*` and `/jsonrpc`.
- **dRPC** (`maxBatchSize: 3`) and **Sentio** (`https://tron.rpc.sentio.xyz`, `maxBatchSize: 5`, mainnet) serve `/jsonrpc` (`httpApi: false`, `jsonRpc: true`), so `eth_*` calls route to them while native `/wallet/*` calls stay on HTTP-capable nodes.
- **HTTP-only FullNodes** (such as `https://api.nileex.io`, `jsonRpc: false`) still verify chain identity via block 0's `blockID` suffix (`/wallet/getblockbynum`) and track head height via `/wallet/getnowblock`.

Broadcasts (`wallet/broadcasttransaction`, `wallet/broadcasthex`) fail over on transient transport or `SERVER_BUSY` errors and treat `DUP_TRANSACTION_ERROR` on retry as already accepted, while deterministic validation errors (`SIGERROR`, `CONTRACT_VALIDATE_ERROR`, `BANDWIDTH_ERROR`, `TAPOS_ERROR`, etc.) fail immediately without retrying.

## Verification

```sh
SMART_RPC_LIVE_TRON=1 pnpm --filter @smart-rpc/tron test
```
