---
title: Soneium
description: Sony OP Stack Layer 2 rollup with live-verified public defaults across dRPC, Tenderly, Sentio, Soneium, and PublicNode.
---

`@bloxwap/smart-rpc/soneium` routes Soneium mainnet (`eip155:1868`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { soneium } from "@bloxwap/smart-rpc/soneium";

const rpc = createSmartRpc({ transports: [soneium()] });
const head = await rpc.request({ chainId: "eip155:1868", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://soneium.drpc.org` | archive, batch 3, logs 100, no filters |
| Tenderly | `https://soneium.gateway.tenderly.co` | archive, batch 10 |
| Sentio | `https://soneium-mainnet.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| Soneium | `https://rpc.soneium.org` | archive, batch 10, no filters |
| PublicNode | `https://soneium-rpc.publicnode.com` | pruned, batch 10 |

## Exports

- `soneium(options?)` — mainnet `RpcPool` (`eip155:1868`)
- `SONEIUM_CHAIN_ID` (`1868`), `SONEIUM_MAINNET_CAIP` (`"eip155:1868"`), `SONEIUM_NATIVE_CURRENCY`, `SONEIUM_RPC_URL`
- `SONEIUM_MAINNET_REGISTRY`, `SONEIUM_MAINNET_ENDPOINTS`
