---
title: Morph
description: Morph consumer Layer 2 with live-verified archive defaults across dRPC, Morph, Morph BGW, and Morph QuickNode.
---

`@bloxwap/smart-rpc/morph` routes Morph mainnet (`eip155:2818`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { morph } from "@bloxwap/smart-rpc/morph";

const rpc = createSmartRpc({ transports: [morph()] });
const head = await rpc.request({ chainId: "eip155:2818", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~1.8s hybrid L2 blocks (measured 2026-12-17: 200 blocks in 354s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://morph.drpc.org` | archive, batch 3, logs 100, no filters |
| Morph | `https://rpc.morph.network` | archive, batch 10 |
| Morph BGW | `https://rpc-bgw.morph.network` | archive, batch 10 |
| Morph QuickNode | `https://rpc-quicknode.morph.network` | archive, batch 10 |

## Exports

- `morph(options?)` — mainnet `RpcPool` (`eip155:2818`)
- `MORPH_CHAIN_ID` (`2818`), `MORPH_MAINNET_CAIP` (`"eip155:2818"`), `MORPH_NATIVE_CURRENCY`, `MORPH_RPC_URL`
- `MORPH_MAINNET_REGISTRY`, `MORPH_MAINNET_ENDPOINTS`
