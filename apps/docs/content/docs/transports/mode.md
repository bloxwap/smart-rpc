---
title: Mode
description: Mode OP Stack Layer 2 with live-verified archive defaults across Sentio and Mode official RPC.
---

`@bloxwap/smart-rpc/mode` routes Mode mainnet (`eip155:34443`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { mode } from "@bloxwap/smart-rpc/mode";

const rpc = createSmartRpc({ transports: [mode()] });
const head = await rpc.request({ chainId: "eip155:34443", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Sentio | `https://mode-mainnet.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| Mode | `https://mainnet.mode.network` | archive, batch 10 |

## Exports

- `mode(options?)` — mainnet `RpcPool` (`eip155:34443`)
- `MODE_CHAIN_ID` (`34443`), `MODE_MAINNET_CAIP` (`"eip155:34443"`), `MODE_NATIVE_CURRENCY`, `MODE_RPC_URL`
- `MODE_MAINNET_REGISTRY`, `MODE_MAINNET_ENDPOINTS`
