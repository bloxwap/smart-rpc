---
title: Scroll
description: "Scroll mainnet transport (eip155:534352) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`scroll()` serves Scroll mainnet (`eip155:534352`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { scroll } from "@bloxwap/smart-rpc/scroll";

const rpc = createSmartRpc({ transports: [scroll()] });
await rpc.request({ chainId: "eip155:534352", method: "eth_blockNumber" });
```

`SCROLL_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: dRPC, Sentio, PublicNode, Pocket Network, and Scroll official (`https://rpc.scroll.io`). All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** All five defaults returned distinct historical state at block 1 and are marked `archive: true`.
- **HTTP batching and budgets:** Batching caps at 3 items on dRPC, 5 on Sentio, and 10 on PublicNode, Pocket Network, and Scroll official. Pocket Network retains its published 2,000 requests/IP/minute limit (`rps: 33`).
- **Excluded methods and log spans:** dRPC, Sentio, Pocket Network, and Scroll official exclude stateful filter methods. dRPC and Sentio cap `eth_getLogs` spans at 100 blocks.
- **Block tags:** `latest` and `pending` only; default providers rejected `safe` or disagreed on `finalized` height during review.

Blocks arrive every ~2s (measured 2026-12-17: 1,000 blocks in 2,000s), so the factory sets `blockTimeMs: 2000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, OnFinality, and thirdweb.
