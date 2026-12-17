---
title: Doma
description: Doma domain-protocol Layer 2 with live-verified archive defaults across Doma official RPC and dRPC.
---

`@bloxwap/smart-rpc/doma` routes Doma mainnet (`eip155:97477`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { doma } from "@bloxwap/smart-rpc/doma";

const rpc = createSmartRpc({ transports: [doma()] });
const head = await rpc.request({ chainId: "eip155:97477", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Doma | `https://rpc.doma.xyz` | archive, batch 10, no filters |
| dRPC | `https://doma.drpc.org` | archive, batch 3, logs 100, no filters |

## Exports

- `doma(options?)` — mainnet `RpcPool` (`eip155:97477`)
- `DOMA_CHAIN_ID` (`97477`), `DOMA_MAINNET_CAIP` (`"eip155:97477"`), `DOMA_NATIVE_CURRENCY`, `DOMA_RPC_URL`
- `DOMA_MAINNET_REGISTRY`, `DOMA_MAINNET_ENDPOINTS`
