---
title: Gensyn
description: Gensyn AI compute rollup with live-verified archive defaults across Conduit and Alchemy Public.
---

`@bloxwap/smart-rpc/gensyn` routes Gensyn mainnet (`eip155:685689`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { gensyn } from "@bloxwap/smart-rpc/gensyn";

const rpc = createSmartRpc({ transports: [gensyn()] });
const head = await rpc.request({ chainId: "eip155:685689", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Conduit | `https://rpc-gensyn-mainnet.t.conduit.xyz` | archive, batch 10 |
| Alchemy Public | `https://gensyn-mainnet.g.alchemy.com/public` | archive, batch 10, logs 10, no filters |

## Exports

- `gensyn(options?)` — mainnet `RpcPool` (`eip155:685689`)
- `GENSYN_CHAIN_ID` (`685689`), `GENSYN_MAINNET_CAIP` (`"eip155:685689"`), `GENSYN_NATIVE_CURRENCY`, `GENSYN_RPC_URL`
- `GENSYN_MAINNET_REGISTRY`, `GENSYN_MAINNET_ENDPOINTS`
