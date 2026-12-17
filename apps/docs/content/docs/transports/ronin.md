---
title: Ronin
description: Gaming EVM Layer 1 with live-verified defaults across dRPC, Ronin official RPC, and archive-backed Tenderly.
---

`@bloxwap/smart-rpc/ronin` routes Ronin mainnet (`eip155:2020`, native currency `RON`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { ronin } from "@bloxwap/smart-rpc/ronin";

const rpc = createSmartRpc({ transports: [ronin()] });
const head = await rpc.request({ chainId: "eip155:2020", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s DPoS blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://ronin.drpc.org` | pruned, batch 3, logs 100, no filters |
| Ronin | `https://api.roninchain.com/rpc` | pruned, batch 3, no filters |
| Tenderly | `https://ronin.gateway.tenderly.co` | archive, batch 10 |

## Exports

- `ronin(options?)` — mainnet `RpcPool` (`eip155:2020`)
- `RONIN_CHAIN_ID` (`2020`), `RONIN_MAINNET_CAIP` (`"eip155:2020"`), `RONIN_NATIVE_CURRENCY`, `RONIN_RPC_URL`
- `RONIN_MAINNET_REGISTRY`, `RONIN_MAINNET_ENDPOINTS`
