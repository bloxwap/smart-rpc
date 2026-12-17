---
title: Cronos
description: Cronos EVM Layer 1 with live-verified defaults across dRPC, PublicNode, Cronos, and VVS Finance.
---

`@bloxwap/smart-rpc/cronos` routes Cronos mainnet (`eip155:25`, native currency `CRO`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { cronos } from "@bloxwap/smart-rpc/cronos";

const rpc = createSmartRpc({ transports: [cronos()] });
const head = await rpc.request({ chainId: "eip155:25", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~500ms CometBFT blocks (measured 2026-12-17: 200 blocks in 100s). Lag tolerance is two blocks.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| dRPC | `https://cronos.drpc.org` | archive, batch 3, logs 100, no filters |
| PublicNode | `https://cronos-evm-rpc.publicnode.com` | pruned, batch 10 |
| Cronos | `https://evm.cronos.org` | archive, batch 10, no filters |
| VVS Finance | `https://rpc.vvs.finance` | archive, batch 10, no filters |

## Exports

- `cronos(options?)` — mainnet `RpcPool` (`eip155:25`)
- `CRONOS_CHAIN_ID` (`25`), `CRONOS_MAINNET_CAIP` (`"eip155:25"`), `CRONOS_NATIVE_CURRENCY`, `CRONOS_RPC_URL`
- `CRONOS_MAINNET_REGISTRY`, `CRONOS_MAINNET_ENDPOINTS`
