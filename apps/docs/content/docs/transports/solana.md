---
title: Solana
description: "Solana JSON-RPC transport (solana:mainnet, devnet, testnet) with genesis verification, slot tracking, and token buckets."
---

`solana()` routes Solana JSON-RPC reads and broadcasts through `@smart-rpc/core` using `fetch` directly (no `viem` dependency). It verifies `getGenesisHash` before routing application traffic, tracks live cluster slots with `getSlot`, and enforces method safety, capability exclusions, and conservative per-provider token buckets.

```ts
import { createProviders, createSmartRpc } from "@bloxwap/smart-rpc";
import { solana } from "@bloxwap/smart-rpc/solana";

const providers = createProviders({
  alchemy: process.env.ALCHEMY_API_KEY,
  custom: {
    "solana:mainnet": [{ url: process.env.QUICKNODE_SOLANA_URL!, label: "quicknode:solana" }],
  },
});

const rpc = createSmartRpc({
  transports: [solana({ providers })],
});

const slot = await rpc.request({
  chainId: "solana:mainnet",
  method: "getSlot",
  params: [{ commitment: "confirmed" }],
});

const balance = await rpc.request({
  chainId: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  method: "getBalance",
  params: ["Vote111111111111111111111111111111111111111"],
});
```

## Clusters and CAIP-2 IDs

Pass `cluster: "mainnet" | "devnet" | "testnet"` (default `"mainnet"`). Each cluster registers both its human-readable alias and its canonical genesis-hash CAIP-2 ID:

| Cluster | Genesis hash (`getGenesisHash`) | Registered CAIP-2 IDs |
| --- | --- | --- |
| Mainnet | `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d` | `solana:mainnet`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d` |
| Devnet | `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` | `solana:devnet`, `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` |
| Testnet | `4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY` | `solana:testnet`, `solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY` |

Slots arrive roughly every `220ms` (`slotTimeMs: 220`), setting the default `headLag.maxLag` to `5` slots (~1 second). An endpoint reporting a mismatched genesis hash is quarantined before serving caller reads.

## Default registry and capabilities

Mainnet defaults include Solana's public cluster (`api.mainnet.solana.com`), Sentio (`solana.rpc.sentio.xyz`), PublicNode (`solana-rpc.publicnode.com`), and Pocket Network (`solana.api.pocket.network`) with conservative local token buckets. Keyed endpoints from `createProviders()` or custom `endpoints` are recommended for production traffic and heavy indexed queries:

| Provider | Default budget | Method routing notes |
| --- | --- | --- |
| Solana public cluster | `rps: 3`, `burst: 6` | Serves all standard read methods within public cluster method limits. |
| Sentio | `rps: 4`, `burst: 8` | Keyless HTTPS gateway (`https://solana.rpc.sentio.xyz`). |
| PublicNode | `rps: 4`, `burst: 8` | Keyless gateway excludes token-gated indexed scans (`getProgramAccounts`, `getTokenAccountsByOwner`, `getTokenAccountsByDelegate`, `getTokenAccountBalance`, `getTokenSupply`, `getTokenLargestAccounts`, `getSupply`, `getLargestAccounts`) so callers never receive terminal `-32602` / HTTP 403 errors. |
| Pocket Network | `rps: 3`, `burst: 3` | Excludes `getTokenAccountsByOwner` and `getProgramAccounts`. |

Custom endpoints replace the cluster defaults and accept `headers`, `publicUrl` (redacted URL for logs and snapshots), `rps`, `burst`, `providerGroup`, `unsupportedMethods`, and `scope`:

```ts
solana({
  endpoints: [
    {
      label: "primary-solana",
      url: process.env.SOLANA_RPC_URL!,
      publicUrl: "https://rpc.example.com/solana",
      rps: 25,
      burst: 50,
    },
  ],
});
```

## Method safety, commitment, and caching

- **Safe reads:** Known idempotent Solana reads (`getAccountInfo`, `getBalance`, `getBlock`, `getLatestBlockhash`, `getMultipleAccounts`, `getSlot`, `getTransaction`, `simulateTransaction`, etc.) may be coalesced, retried, and hedged. Unknown methods and side-effecting calls (`sendBundle`, `requestAirdrop`) are sent once.
- **Broadcasts:** `sendTransaction` and `sendRawTransaction` use rebroadcast failover semantics on transient transport errors.
- **Head sensitivity:** Fixed-slot, signature, cluster-constant, and `commitment: "finalized"` reads can route to any healthy node; `processed` and `confirmed` live state reads prefer endpoints within `headLag.maxLag`.
- **Caching:** Cluster constants (`getGenesisHash`, `getEpochSchedule`, `getIdentity`, `getVersion`) and finalized `getTransaction` results cache as immutable; live reads use freshness-bounded caching; `getSignaturesForAddress` and `getSignatureStatuses` coalesce in-flight requests without caching.
- **Rate limits:** Solana's `-32005` ("node unhealthy" / behind cluster) is treated as a node health failure unless paired with HTTP `429` or rate-limit messaging.

## Verification

```sh
SMART_RPC_LIVE_SOLANA=1 pnpm --filter @smart-rpc/solana test
```
