---
title: Unichain
description: "Unichain mainnet transport (eip155:130) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`unichain()` serves Unichain mainnet (`eip155:130`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, so routing, retries, cancellation, budgets, caches, and identity quarantine use the same implementation as other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { unichain } from "@bloxwap/smart-rpc/unichain";

const rpc = createSmartRpc({ transports: [unichain()] });
await rpc.request({ chainId: "eip155:130", method: "eth_blockNumber" });
```

`UNICHAIN_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: Unichain official (`https://mainnet.unichain.org`), dRPC, Sentio, Tenderly, and PublicNode. All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** Unichain official, dRPC, Sentio, and Tenderly returned distinct historical state at block 1 and are marked `archive: true`. PublicNode rejects keyless archive reads and stays `archive: false`.
- **HTTP batching:** Allowed when `batch` is enabled, capped at 3 items on dRPC, 5 on Sentio and Tenderly, and 10 on Unichain official and PublicNode.
- **Excluded methods and log spans:** Unichain official, dRPC, and Sentio exclude the six stateful filter methods. dRPC and Sentio cap `eth_getLogs` spans at 100 blocks.
- **Block tags:** `latest` and `pending` only; default providers disagreed on `finalized` height during review. Configure a verified provider explicitly to enable `safe` or `finalized` tags, debug/trace, numeric pinning, or subscriptions.

Blocks arrive every ~1s (measured 2026-12-17: 1,000 blocks in 1,000s), so the factory sets `blockTimeMs: 1000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, OnFinality, and thirdweb.
