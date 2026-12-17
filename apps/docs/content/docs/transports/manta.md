---
title: Manta Pacific
description: Manta Pacific modular Layer 2 with live-verified archive defaults across Manta Network, Sentio, Caldera, and Pocket Network.
---

`@bloxwap/smart-rpc/manta` routes Manta Pacific mainnet (`eip155:169`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { manta } from "@bloxwap/smart-rpc/manta";

const rpc = createSmartRpc({ transports: [manta()] });
const head = await rpc.request({ chainId: "eip155:169", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (10s Manta Pacific blocks (measured 2026-12-17: 200 blocks in 2,000s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Manta Network | `https://pacific-rpc.manta.network/http` | archive, batch 10 |
| Sentio | `https://manta-pacific-mainnet.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| Caldera | `https://manta-pacific.calderachain.xyz/http` | archive, batch 10 |
| Pocket Network | `https://manta.api.pocket.network` | archive, batch 10, 33 rps, no filters |

## Exports

- `manta(options?)` — mainnet `RpcPool` (`eip155:169`)
- `MANTA_CHAIN_ID` (`169`), `MANTA_MAINNET_CAIP` (`"eip155:169"`), `MANTA_NATIVE_CURRENCY`, `MANTA_RPC_URL`
- `MANTA_MAINNET_REGISTRY`, `MANTA_MAINNET_ENDPOINTS`
