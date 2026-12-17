---
title: Shape
description: Shape creator Layer 2 with live-verified archive defaults across Alchemy Public and Shape official RPC.
---

`@bloxwap/smart-rpc/shape` routes Shape mainnet (`eip155:360`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { shape } from "@bloxwap/smart-rpc/shape";

const rpc = createSmartRpc({ transports: [shape()] });
const head = await rpc.request({ chainId: "eip155:360", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Alchemy Public | `https://shape-mainnet.g.alchemy.com/public` | archive, batch 10, logs 10, no filters |
| Shape | `https://mainnet.shape.network` | archive, batch 10 |

## Exports

- `shape(options?)` — mainnet `RpcPool` (`eip155:360`)
- `SHAPE_CHAIN_ID` (`360`), `SHAPE_MAINNET_CAIP` (`"eip155:360"`), `SHAPE_NATIVE_CURRENCY`, `SHAPE_RPC_URL`
- `SHAPE_MAINNET_REGISTRY`, `SHAPE_MAINNET_ENDPOINTS`
