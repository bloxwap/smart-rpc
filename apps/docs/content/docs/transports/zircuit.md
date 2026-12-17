---
title: Zircuit
description: Zircuit AI-secured zkEVM Layer 2 with live-verified defaults across Zircuit official RPC and archive-backed Sentio.
---

`@bloxwap/smart-rpc/zircuit` routes Zircuit mainnet (`eip155:48900`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { zircuit } from "@bloxwap/smart-rpc/zircuit";

const rpc = createSmartRpc({ transports: [zircuit()] });
const head = await rpc.request({ chainId: "eip155:48900", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s zk-rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Zircuit | `https://mainnet.zircuit.com` | pruned, batch 10 |
| Sentio | `https://zircuit.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |

## Exports

- `zircuit(options?)` — mainnet `RpcPool` (`eip155:48900`)
- `ZIRCUIT_CHAIN_ID` (`48900`), `ZIRCUIT_MAINNET_CAIP` (`"eip155:48900"`), `ZIRCUIT_NATIVE_CURRENCY`, `ZIRCUIT_RPC_URL`
- `ZIRCUIT_MAINNET_REGISTRY`, `ZIRCUIT_MAINNET_ENDPOINTS`
