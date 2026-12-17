---
title: ApeChain
description: Arbitrum Orbit L3 chain with live-verified archive defaults across dRPC, ApeChain official RPC, and Caldera.
---

`@bloxwap/smart-rpc/apechain` routes ApeChain mainnet (`eip155:33139`, native currency `APE`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { apechain } from "@bloxwap/smart-rpc/apechain";

const rpc = createSmartRpc({ transports: [apechain()] });
const head = await rpc.request({ chainId: "eip155:33139", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~1s Arbitrum Orbit blocks (measured 2026-12-17: 200 blocks in 228s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://apechain.drpc.org` | archive, batch 3, logs 100, no filters |
| ApeChain | `https://rpc.apechain.com` | archive, batch 10 |
| Caldera | `https://apechain.calderachain.xyz/http` | archive, batch 10 |

## Exports

- `apechain(options?)` — mainnet `RpcPool` (`eip155:33139`)
- `APECHAIN_CHAIN_ID` (`33139`), `APECHAIN_MAINNET_CAIP` (`"eip155:33139"`), `APECHAIN_NATIVE_CURRENCY`, `APECHAIN_RPC_URL`
- `APECHAIN_MAINNET_REGISTRY`, `APECHAIN_MAINNET_ENDPOINTS`
