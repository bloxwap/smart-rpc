---
title: Flow EVM
description: "Flow EVM equivalence environment backed by Flow's official archive-capable mainnet RPC (rejects eth_call to the zero address)."
---

`@bloxwap/smart-rpc/flow` routes Flow EVM mainnet (`eip155:747`, native currency `FLOW`) over the shared EVM adapter and core pool.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { flow } from "@bloxwap/smart-rpc/flow";

const rpc = createSmartRpc({ transports: [flow()] });
const head = await rpc.request({ chainId: "eip155:747", method: "eth_blockNumber" });
```

## Verified public defaults

Verified live on 2026-12-17 (~800ms Flow EVM blocks (measured 2026-12-17: 200 blocks in 160s). Lag tolerance is one block.):

| Provider | URL | Capabilities |
| :--- | :--- | :--- |
| Flow | `https://mainnet.evm.nodes.onflow.org` | archive, batch 10 |

## Exports

- `flow(options?)` — mainnet `RpcPool` (`eip155:747`)
- `FLOW_CHAIN_ID` (`747`), `FLOW_MAINNET_CAIP` (`"eip155:747"`), `FLOW_NATIVE_CURRENCY`, `FLOW_RPC_URL`
- `FLOW_MAINNET_REGISTRY`, `FLOW_MAINNET_ENDPOINTS`
