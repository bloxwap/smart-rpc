---
title: BOB
description: Build on Bitcoin (BOB) hybrid Layer 2 with live-verified archive defaults across BOB, dRPC, Sentio, and Tenderly.
---

`@bloxwap/smart-rpc/bob` routes BOB mainnet (`eip155:60808`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { bob } from "@bloxwap/smart-rpc/bob";

const rpc = createSmartRpc({ transports: [bob()] });
const head = await rpc.request({ chainId: "eip155:60808", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| BOB | `https://rpc.gobob.xyz` | archive, batch 10 |
| dRPC | `https://bob.drpc.org` | archive, batch 3, logs 100, no filters |
| Sentio | `https://bob.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| Tenderly | `https://bob.gateway.tenderly.co` | archive, batch 10, logs 1 |

## Exports

- `bob(options?)` — mainnet `RpcPool` (`eip155:60808`)
- `BOB_CHAIN_ID` (`60808`), `BOB_MAINNET_CAIP` (`"eip155:60808"`), `BOB_NATIVE_CURRENCY`, `BOB_RPC_URL`
- `BOB_MAINNET_REGISTRY`, `BOB_MAINNET_ENDPOINTS`
