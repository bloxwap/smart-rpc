---
title: Metis
description: Metis Andromeda optimistic rollup with live-verified archive defaults across Metis, dRPC, Nodies, Sentio, and Pocket Network.
---

`@bloxwap/smart-rpc/metis` routes Metis mainnet (`eip155:1088`, native currency `METIS`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { metis } from "@bloxwap/smart-rpc/metis";

const rpc = createSmartRpc({ transports: [metis()] });
const head = await rpc.request({ chainId: "eip155:1088", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~12s Andromeda blocks (measured 2026-12-17: 200 blocks in 2,515s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Metis | `https://andromeda.metis.io` | archive, batch 10 |
| dRPC | `https://metis.drpc.org` | archive, batch 3, logs 100, no filters |
| Nodies | `https://metis-public.nodies.app` | archive, batch 10, logs 10, no filters |
| Sentio | `https://metis.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| Pocket Network | `https://metis.api.pocket.network` | archive, batch 10, 33 rps, no filters |

## Exports

- `metis(options?)` — mainnet `RpcPool` (`eip155:1088`)
- `METIS_CHAIN_ID` (`1088`), `METIS_MAINNET_CAIP` (`"eip155:1088"`), `METIS_NATIVE_CURRENCY`, `METIS_RPC_URL`
- `METIS_MAINNET_REGISTRY`, `METIS_MAINNET_ENDPOINTS`
