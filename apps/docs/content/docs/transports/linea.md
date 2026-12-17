---
title: Linea
description: "Linea mainnet transport (eip155:59144) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`linea()` serves Linea mainnet (`eip155:59144`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { linea } from "@bloxwap/smart-rpc/linea";

const rpc = createSmartRpc({ transports: [linea()] });
await rpc.request({ chainId: "eip155:59144", method: "eth_blockNumber" });
```

`LINEA_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: dRPC, Sentio, Linea official (`https://rpc.linea.build`), PublicNode, and Tenderly. All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** dRPC, Sentio, Linea official, and Tenderly returned distinct historical state at block 1 (`archive: true`). PublicNode rejects keyless historical reads (`archive: false`).
- **HTTP batching:** Capped at 3 items on dRPC, 5 on Sentio, and 10 on Linea official, PublicNode, and Tenderly.
- **Excluded methods and log spans:** dRPC and Sentio exclude the six stateful filter methods. dRPC, Sentio, and PublicNode cap `eth_getLogs` spans at 100 blocks.
- **Block tags:** `latest` and `pending` only; default providers disagreed on `safe`/`finalized` heights during review. Configure a tested provider explicitly to enable finality tags, debug/trace, pinning, or subscriptions.

The factory sets `blockTimeMs: 2000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir (`linea-mainnet-archive`), and thirdweb.
