---
title: BNB Smart Chain
description: "BNB Smart Chain mainnet transport (eip155:56) defaults, native BNB metadata, and dedicated endpoint configuration."
---

`bsc()` registers mainnet `eip155:56`, with BNB as its 18-decimal native currency. It composes the Ethereum adapter and shared core; retry, breaker, scoring, caching, cancellation, and probe policy remain shared.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { bsc, BSC_MAINNET_REGISTRY } from "@bloxwap/smart-rpc/bsc";

const rpc = createSmartRpc({
  transports: [bsc({
    endpoints: [
      ...BSC_MAINNET_REGISTRY,
      {
        url: process.env.BSC_RPC_URL!,
        headers: { Authorization: `Bearer ${process.env.BSC_RPC_TOKEN!}` },
        capabilities: { archive: true, blockTags: ["latest", "safe", "finalized"] },
      },
    ],
  })],
});
```

Only declare a capability after checking the chosen provider. Passing `endpoints` replaces the defaults; spreading the registry retains them. The factory fixes chain identity to BSC mainnet and quarantines wrong-chain responses before routing a user call.

The [official endpoint documentation](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/) lists public dataseeds, disables their `eth_getLogs`, and documents 10,000 requests per five minutes. Defaults include three BNB Chain public dataseeds (`https://bsc-dataseed-public.bnbchain.org`, `https://bsc-dataseed.bnbchain.org`, and `https://bsc-dataseed1.ninicoin.io`) under one provider group (`bnb-public-dataseeds`): 5 requests/s and burst 10 per URL, plus a shared 10 requests/s and burst 20 ceiling. Those are conservative local settings, not purchased capacity. The group covers identity, probes, retries and races within the pool; other processes sharing an IP still consume the provider allowance. Supplying any default dataseed URL explicitly retains its restrictions and budgets.

The registry also includes Sentio (`https://bsc.rpc.sentio.xyz`) and PublicNode (`https://bsc-rpc.publicnode.com`). Logs skip the three dataseeds and go to Sentio (`maxLogBlockRange: 1000`), PublicNode (which requires an `address`), or a configured capable provider; a pool made only of dataseeds rejects logs locally without harming endpoint health. Numeric historical state routes only to Sentio, whose `archive` flag was verified live on 2026-12-08. No batch size, WebSocket URL, debug/trace support, or finality-tag capability is invented. Public defaults disable those capabilities and numeric state pinning; `latest` remains `latest`, while unsupported historical/finalized state is rejected. Explicit provider configurations can enable tested capabilities.

The [BSC API documentation](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/bsc-api-list/) describes Parlia finality APIs and execution-layer blob sidecars. `BSC_EXTENSION_METHODS` identifies these extensions, which require an explicit endpoint `supportedMethods` allowlist (include `eth_chainId` and `eth_blockNumber` as well as the selected methods). JSON results retain provider fields, sidecars and quantities unchanged. `eth_getFinalizedHeader` validator thresholds remain caller-supplied; this adapter applies no Ethereum epoch timing. `eth_newFinalizedHeaderFilter` is stateful and never raced or coalesced.

Blocks arrive every about 450ms (measured 2026-11-08), so the factory passes `blockTimeMs: 450` and the default `headLag.maxLag` is 2 blocks, about one second of staleness. An endpoint further behind does not lead, race or hedge `latest`, `pending` or other head reads while a fresh endpoint can serve them; it still serves block-number, block-hash, `safe`/`finalized` and transaction reads, and remains a failover. Pass `blockTimeMs` or `headLag: { maxLag }` to change it.

Run deterministic tests with `pnpm --filter @smart-rpc/bsc test`. An optional live identity/head smoke test runs with `SMART_RPC_BSC_LIVE=1 pnpm --filter @smart-rpc/bsc test`. Set `BSC_RPC_URL` for a dedicated provider; adding `BSC_ARCHIVE_BLOCK=0x...` enables archive/finalized checks. Public smoke tests are deliberately excluded from normal CI and do not establish an SLA or a provider's production limits.
