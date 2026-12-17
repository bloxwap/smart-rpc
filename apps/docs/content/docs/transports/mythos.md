---
title: Mythos
description: Mythos Chain EVM rollup backed by Alchemy's live-verified archive public endpoint.
---

`@bloxwap/smart-rpc/mythos` routes Mythos mainnet (`eip155:42018`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { mythos } from "@bloxwap/smart-rpc/mythos";

const rpc = createSmartRpc({ transports: [mythos()] });
const head = await rpc.request({ chainId: "eip155:42018", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (1s rollup blocks (measured 2026-12-17: 200 blocks in 200s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Alchemy Public | `https://mythos-mainnet.g.alchemy.com/public` | archive, batch 10, logs 10, no filters |

## Exports

- `mythos(options?)` — mainnet `RpcPool` (`eip155:42018`)
- `MYTHOS_CHAIN_ID` (`42018`), `MYTHOS_MAINNET_CAIP` (`"eip155:42018"`), `MYTHOS_NATIVE_CURRENCY`, `MYTHOS_RPC_URL`
- `MYTHOS_MAINNET_REGISTRY`, `MYTHOS_MAINNET_ENDPOINTS`
