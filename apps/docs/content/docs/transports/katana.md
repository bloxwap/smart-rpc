---
title: Katana
description: Polygon/GSR DeFi Layer 2 rollup with live-verified archive defaults across Katana RPC, Katana Network, Sentio, and dRPC.
---

`@bloxwap/smart-rpc/katana` routes Katana mainnet (`eip155:747474`, native currency `ETH`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { katana } from "@bloxwap/smart-rpc/katana";

const rpc = createSmartRpc({ transports: [katana()] });
const head = await rpc.request({ chainId: "eip155:747474", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (1s blocks (measured 2026-12-17: 200 blocks in 200s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Katana RPC | `https://rpc.katanarpc.com` | archive, batch 10 |
| Katana | `https://rpc.katana.network` | archive, batch 10 |
| Sentio | `https://katana.rpc.sentio.xyz` | archive, batch 5, logs 10, no filters |
| dRPC | `https://katana.drpc.org` | archive, batch 3, logs 100, no filters |

## Exports

- `katana(options?)` — mainnet `RpcPool` (`eip155:747474`)
- `KATANA_CHAIN_ID` (`747474`), `KATANA_MAINNET_CAIP` (`"eip155:747474"`), `KATANA_NATIVE_CURRENCY`, `KATANA_RPC_URL`
- `KATANA_MAINNET_REGISTRY`, `KATANA_MAINNET_ENDPOINTS`
