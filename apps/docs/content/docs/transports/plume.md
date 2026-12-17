---
title: Plume
description: RWA-focused EVM chain with live-verified keyless defaults across dRPC and Plume official RPC.
---

`@bloxwap/smart-rpc/plume` routes Plume mainnet (`eip155:98866`, native currency `PLUME`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { plume } from "@bloxwap/smart-rpc/plume";

const rpc = createSmartRpc({ transports: [plume()] });
const head = await rpc.request({ chainId: "eip155:98866", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~400ms Arbitrum Orbit blocks (measured 2026-12-17: 200 blocks in 78s). Lag tolerance scales to ~1s of blocks.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://plume-mainnet.drpc.org` | pruned, batch 3, logs 100, no filters |
| Plume | `https://rpc.plume.org` | archive, batch 10 |

## Exports

- `plume(options?)` — mainnet `RpcPool` (`eip155:98866`)
- `PLUME_CHAIN_ID` (`98866`), `PLUME_MAINNET_CAIP` (`"eip155:98866"`), `PLUME_NATIVE_CURRENCY`, `PLUME_RPC_URL`
- `PLUME_MAINNET_REGISTRY`, `PLUME_MAINNET_ENDPOINTS`
