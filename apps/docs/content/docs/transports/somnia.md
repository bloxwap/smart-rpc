---
title: Somnia
description: High-throughput 100ms EVM Layer 1 with live-verified defaults across PublicNode, Somnia, and Ankr.
---

`@bloxwap/smart-rpc/somnia` routes Somnia mainnet (`eip155:5031`, native currency `SOMI`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { somnia } from "@bloxwap/smart-rpc/somnia";

const rpc = createSmartRpc({ transports: [somnia()] });
const head = await rpc.request({ chainId: "eip155:5031", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (100ms high-throughput blocks (measured 2026-12-17: 200 blocks in 20s). Lag tolerance scales to ~1s of blocks (maxLag 10).):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| PublicNode | `https://somnia-rpc.publicnode.com` | pruned, batch 10 |
| Somnia | `https://api.infra.mainnet.somnia.network` | archive, batch 10 |
| Ankr | `https://rpc.ankr.com/somnia_mainnet` | archive, batch 10 |

## Exports

- `somnia(options?)` — mainnet `RpcPool` (`eip155:5031`)
- `SOMNIA_CHAIN_ID` (`5031`), `SOMNIA_MAINNET_CAIP` (`"eip155:5031"`), `SOMNIA_NATIVE_CURRENCY`, `SOMNIA_RPC_URL`
- `SOMNIA_MAINNET_REGISTRY`, `SOMNIA_MAINNET_ENDPOINTS`
