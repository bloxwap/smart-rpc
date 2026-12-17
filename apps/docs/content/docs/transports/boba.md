---
title: Boba Network
description: Boba Network Ethereum L2 with live-verified archive defaults across Tenderly, Boba Network, and Alchemy Public.
---

`@bloxwap/smart-rpc/boba` routes Boba Network mainnet (`eip155:288`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { boba } from "@bloxwap/smart-rpc/boba";

const rpc = createSmartRpc({ transports: [boba()] });
const head = await rpc.request({ chainId: "eip155:288", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s optimistic rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Tenderly | `https://gateway.tenderly.co/public/boba-ethereum` | archive, batch 5 |
| Boba Network | `https://mainnet.boba.network` | archive, batch 10 |
| Alchemy Public | `https://boba-mainnet.g.alchemy.com/public` | archive, batch 10, logs 10, no filters |

## Exports

- `boba(options?)` — mainnet `RpcPool` (`eip155:288`)
- `BOBA_CHAIN_ID` (`288`), `BOBA_MAINNET_CAIP` (`"eip155:288"`), `BOBA_NATIVE_CURRENCY`, `BOBA_RPC_URL`
- `BOBA_MAINNET_REGISTRY`, `BOBA_MAINNET_ENDPOINTS`
