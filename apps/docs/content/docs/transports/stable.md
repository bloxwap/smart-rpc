---
title: Stable
description: USDT0-native stablecoin EVM Layer 1 with live-verified defaults across Sentio, dRPC, Tenderly, and Stable official RPC.
---

`@bloxwap/smart-rpc/stable` routes Stable mainnet (`eip155:988`, native currency `USDT0`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { stable } from "@bloxwap/smart-rpc/stable";

const rpc = createSmartRpc({ transports: [stable()] });
const head = await rpc.request({ chainId: "eip155:988", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~700ms stablecoin L1 blocks (measured 2026-12-17: 200 blocks in 139s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Sentio | `https://stable-mainnet.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| dRPC | `https://stable-mainnet.drpc.org` | pruned, batch 3, logs 1, no filters |
| Tenderly | `https://stable.gateway.tenderly.co` | archive, batch 10, logs 10 |
| Stable | `https://rpc.stable.xyz` | pruned, batch 10 |

## Exports

- `stable(options?)` — mainnet `RpcPool` (`eip155:988`)
- `STABLE_CHAIN_ID` (`988`), `STABLE_MAINNET_CAIP` (`"eip155:988"`), `STABLE_NATIVE_CURRENCY`, `STABLE_RPC_URL`
- `STABLE_MAINNET_REGISTRY`, `STABLE_MAINNET_ENDPOINTS`
