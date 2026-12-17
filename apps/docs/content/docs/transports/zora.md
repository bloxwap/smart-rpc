---
title: Zora
description: Zora Network OP Stack Layer 2 with live-verified archive defaults across Zora official RPC and dRPC.
---

`@bloxwap/smart-rpc/zora` routes Zora mainnet (`eip155:7777777`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { zora } from "@bloxwap/smart-rpc/zora";

const rpc = createSmartRpc({ transports: [zora()] });
const head = await rpc.request({ chainId: "eip155:7777777", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Zora | `https://rpc.zora.energy` | archive, batch 10 |
| dRPC | `https://zora.drpc.org` | archive, batch 3, logs 100, no filters |

## Exports

- `zora(options?)` — mainnet `RpcPool` (`eip155:7777777`)
- `ZORA_CHAIN_ID` (`7777777`), `ZORA_MAINNET_CAIP` (`"eip155:7777777"`), `ZORA_NATIVE_CURRENCY`, `ZORA_RPC_URL`
- `ZORA_MAINNET_REGISTRY`, `ZORA_MAINNET_ENDPOINTS`
