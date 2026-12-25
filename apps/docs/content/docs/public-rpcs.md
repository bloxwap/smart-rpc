---
title: Public RPC registry
description: Built-in keyless HTTPS defaults across 68 networks, covering archive flags, rate limits, and batch policies.
---

Reviewed on 2026-11-07, re-audited on 2026-11-08, verified for release on 2026-11-17, performance-refreshed on 2026-12-08, and expanded across 35 additional live-verified EVM and non-EVM chains on 2026-12-17. The built-in transports cover 68 networks with 240 keyless public HTTPS endpoints (including 7 eligible HyperEVM mainnet sources in its rolling ranking file). See the [performance audit](/docs/performance-audit/) for measurements and limitations. Each standard chain registry has at most five defaults; smaller lists are intentional where fewer fast, burst-stable services could be substantiated. The registry is a researched snapshot, not a claim that every public RPC has been found or will remain available.

## How the defaults work

Each chain package supplies endpoint data to the shared pool. EVM pools check `eth_chainId`, and Solana pools check `getGenesisHash`, before admitting an endpoint. The pool scores responses, races safe reads, fails over on eligible errors, observes request budgets, cools down rate-limited providers, and ejects failing providers with the circuit breaker. Every network has its own pool; a testnet RPC cannot serve a mainnet request.

Candidates were collected from [Chainlist](https://chainlist.org), official network documentation, and provider documentation. `sourceUrls` records the exact sources and `reviewedAt` records the documentation review date. Documentation review establishes intended public access. Live identity/head checks establish only what a service returned from one location at one time; they do not establish archive depth, every RPC method, every precompile, or future uptime. Registries that set `archive: true` record the repeated historical-state probes in their source comments.

`archive: true` is set only on public endpoints that returned distinct historical state for block 1 (or post-Nitro/post-Bedrock historical blocks where documented) plus spread historical blocks, and never where a provider documents non-archive nodes (Forno). A successful answer alone is not proof: HyperEVM's community nodes (Hypurrscan, Stakely) and the official RPC answer numeric blocks from latest state, returning the current balance for every block. On HyperEVM, Sentio, dRPC, PublicNode, Purroof, and Pocket keep `archive: true` because their historical balances were distinct and repeatable; Sentio sets `precompiles: false` because it does not execute HyperCore read precompiles (`0x...0800-0x...08ff`). Mantle, X Layer, Plasma, Ethereum, Optimism, Base, Arbitrum, Polygon, BSC, Avalanche, Gnosis, Robinhood, Flare, and Etherlink were re-checked by comparing historical values across blocks on 2026-12-08.

The defaults are general-purpose HTTP endpoints that do not need an account or API key. WebSocket URLs may be retained as documented metadata, but are not added to HTTP pools. Transaction-only relays, free account plans, placeholder URLs, and services that could not be substantiated are not silently added. Low-allowance services such as 1RPC remain opt-in rather than defaults.

`rps` and `burst` are local token-bucket settings, not provider promises. Calls, identity checks, retries, and probes spend the same tokens within a pool. Multiple pools, applications, or machines sharing an IP do not share this budget. Where numeric public limits are undocumented, chain registries leave them unspecified rather than inventing them. Pocket Network's gateway publishes 2,000 requests per IP per minute; registries that apply that gateway limit use `rps: 33` (Tron, Scroll, zkSync Era, Metis, and Manta Pacific), while HyperEVM caps Pocket conservatively at `rps: 10, burst: 20`, Solana uses `rps: 3, burst: 3`, and Celo and opBNB leave Pocket unbudgeted.

An HTTP 429 or other rate-limit answer does not eject an endpoint or change its score. The pool skips that endpoint for its `Retry-After` (or a cooldown that starts at 1s), halves its local rate, and lets the rate recover with successful use. An endpoint without a configured budget gets a temporary learned one. See [Defaults](/docs/reference/#defaults).

Batch policy: `batch: true` with a `maxBatchSize` is set only where the provider documents a limit, returns one in an error, or repeated live probes passed that size. That currently covers 45 of the 68 registries (Ethereum, Base, Arbitrum, OP Mainnet, Ink, Robinhood, Monad, HyperEVM, Tron, the 31 EVM chains added in v0.9.0–v0.10.0, and Bitcoin mainnet/testnet3). dRPC entries and Ronin's official RPC use 3, Sentio entries (10-item batches return HTTP 429 on Sentio) and Tenderly on Boba, Sonic, Unichain, and zkSync Era use 5, Monad Foundation uses its documented 100, and the others use 10. The remaining 23 registries keep `batch: false` until their providers are probed. These flags only cap batching; it applies only when the caller enables it on the transport.

## Registry exports

The exact URLs, providers, sources, budgets, capabilities, and method restrictions live in each package's `src/registry.ts`.

| Subpath | Registry export | Network | Defaults |
| --- | --- | --- | ---: |
| `@bloxwap/smart-rpc/arbitrum` | `ARBITRUM_MAINNET_REGISTRY` | Arbitrum One, `eip155:42161` | 5 |
| `@bloxwap/smart-rpc/arc` | `ARC_MAINNET_REGISTRY` | Arc, `eip155:5042` | 5 |
| `@bloxwap/smart-rpc/avalanche` | `AVALANCHE_MAINNET_REGISTRY` | Avalanche C-Chain, `eip155:43114` | 5 |
| `@bloxwap/smart-rpc/base` | `BASE_MAINNET_REGISTRY` | Base, `eip155:8453` | 5 |
| `@bloxwap/smart-rpc/berachain` | `BERACHAIN_MAINNET_REGISTRY` | Berachain, `eip155:80094` | 5 |
| `@bloxwap/smart-rpc/bsc` | `BSC_MAINNET_REGISTRY` | BNB Smart Chain, `eip155:56` | 5 |
| `@bloxwap/smart-rpc/celo` | `CELO_MAINNET_REGISTRY` | Celo, `eip155:42220` | 5 |
| `@bloxwap/smart-rpc/celo` | `CELO_SEPOLIA_REGISTRY` | Celo Sepolia, `eip155:11142220` | 4 |
| `@bloxwap/smart-rpc/elysium` | `ELYSIUM_MAINNET_REGISTRY` | Elysium, `eip155:99901` | 3 |
| `@bloxwap/smart-rpc/ethereum` | `ETHEREUM_MAINNET_REGISTRY` | Ethereum, `eip155:1` | 5 |
| `@bloxwap/smart-rpc/etherlink` | `ETHERLINK_MAINNET_REGISTRY` | Etherlink, `eip155:42793` | 3 |
| `@bloxwap/smart-rpc/flare` | `FLARE_MAINNET_REGISTRY` | Flare, `eip155:14` | 5 |
| `@bloxwap/smart-rpc/gnosis` | `GNOSIS_MAINNET_REGISTRY` | Gnosis, `eip155:100` | 5 |
| `@bloxwap/smart-rpc/hyperevm` | `HYPEREVM_MAINNET_REGISTRY` | HyperEVM, `eip155:999` | 7 |
| `@bloxwap/smart-rpc/hyperevm` | `HYPEREVM_TESTNET_REGISTRY` | HyperEVM testnet, `eip155:998` | 2 |
| `@bloxwap/smart-rpc/ink` | `INK_MAINNET_REGISTRY` | Ink, `eip155:57073` | 5 |
| `@bloxwap/smart-rpc/linea` | `LINEA_MAINNET_REGISTRY` | Linea, `eip155:59144` | 5 |
| `@bloxwap/smart-rpc/mantle` | `MANTLE_MAINNET_REGISTRY` | Mantle, `eip155:5000` | 4 |
| `@bloxwap/smart-rpc/megaeth` | `MEGAETH_MAINNET_REGISTRY` | MegaETH, `eip155:4326` | 5 |
| `@bloxwap/smart-rpc/monad` | `MONAD_MAINNET_REGISTRY` | Monad, `eip155:143` | 5 |
| `@bloxwap/smart-rpc/opbnb` | `OPBNB_MAINNET_REGISTRY` | opBNB, `eip155:204` | 4 |
| `@bloxwap/smart-rpc/optimism` | `OPTIMISM_MAINNET_REGISTRY` | OP Mainnet, `eip155:10` | 5 |
| `@bloxwap/smart-rpc/plasma` | `PLASMA_MAINNET_REGISTRY` | Plasma, `eip155:9745` | 3 |
| `@bloxwap/smart-rpc/polygon` | `POLYGON_MAINNET_REGISTRY` | Polygon, `eip155:137` | 5 |
| `@bloxwap/smart-rpc/robinhood` | `ROBINHOOD_MAINNET_REGISTRY` | Robinhood Chain, `eip155:4663` | 5 |
| `@bloxwap/smart-rpc/scroll` | `SCROLL_MAINNET_REGISTRY` | Scroll, `eip155:534352` | 5 |
| `@bloxwap/smart-rpc/solana` | `MAINNET_REGISTRY` | Solana mainnet | 4 |
| `@bloxwap/smart-rpc/solana` | `DEVNET_REGISTRY` | Solana devnet | 1 |
| `@bloxwap/smart-rpc/solana` | `TESTNET_REGISTRY` | Solana testnet | 2 |
| `@bloxwap/smart-rpc/sonic` | `SONIC_MAINNET_REGISTRY` | Sonic, `eip155:146` | 5 |
| `@bloxwap/smart-rpc/tempo` | `TEMPO_MAINNET_REGISTRY` | Tempo, `eip155:4217` | 4 |
| `@bloxwap/smart-rpc/tron` | `TRON_MAINNET_REGISTRY` | Tron mainnet, `tron:0x2b6653dc` | 5 |
| `@bloxwap/smart-rpc/tron` | `TRON_SHASTA_REGISTRY` | Tron Shasta testnet, `tron:0x94a9059e` | 2 |
| `@bloxwap/smart-rpc/tron` | `TRON_NILE_REGISTRY` | Tron Nile testnet, `tron:0xcd8690dc` | 3 |
| `@bloxwap/smart-rpc/unichain` | `UNICHAIN_MAINNET_REGISTRY` | Unichain, `eip155:130` | 5 |
| `@bloxwap/smart-rpc/worldchain` | `WORLDCHAIN_MAINNET_REGISTRY` | World Chain, `eip155:480` | 2 |
| `@bloxwap/smart-rpc/xlayer` | `XLAYER_MAINNET_REGISTRY` | X Layer, `eip155:196` | 4 |
| `@bloxwap/smart-rpc/zksync` | `ZKSYNC_MAINNET_REGISTRY` | zkSync Era, `eip155:324` | 5 |
| `@bloxwap/smart-rpc/apechain` | `APECHAIN_MAINNET_REGISTRY` | ApeChain, `eip155:33139` | 3 |
| `@bloxwap/smart-rpc/bitcoin` | `BITCOIN_MAINNET_REGISTRY` | Bitcoin mainnet, `bip122:000000000019d6689c085ae165831e93` | 3 |
| `@bloxwap/smart-rpc/bitcoin` | `BITCOIN_TESTNET_REGISTRY` | Bitcoin testnet3, `bitcoin:testnet` | 2 |
| `@bloxwap/smart-rpc/bitcoin` | `BITCOIN_TESTNET4_REGISTRY` | Bitcoin testnet4, `bitcoin:testnet4` | 1 |
| `@bloxwap/smart-rpc/bob` | `BOB_MAINNET_REGISTRY` | BOB, `eip155:60808` | 4 |
| `@bloxwap/smart-rpc/boba` | `BOBA_MAINNET_REGISTRY` | Boba Network, `eip155:288` | 3 |
| `@bloxwap/smart-rpc/cronos` | `CRONOS_MAINNET_REGISTRY` | Cronos, `eip155:25` | 4 |
| `@bloxwap/smart-rpc/doma` | `DOMA_MAINNET_REGISTRY` | Doma, `eip155:97477` | 2 |
| `@bloxwap/smart-rpc/eclipse` | `ECLIPSE_MAINNET_REGISTRY` | Eclipse mainnet, `solana:eclipse` | 1 |
| `@bloxwap/smart-rpc/eclipse` | `ECLIPSE_TESTNET_REGISTRY` | Eclipse testnet, `solana:eclipse-testnet` | 1 |
| `@bloxwap/smart-rpc/flow` | `FLOW_MAINNET_REGISTRY` | Flow EVM, `eip155:747` | 1 |
| `@bloxwap/smart-rpc/gensyn` | `GENSYN_MAINNET_REGISTRY` | Gensyn, `eip155:685689` | 2 |
| `@bloxwap/smart-rpc/katana` | `KATANA_MAINNET_REGISTRY` | Katana, `eip155:747474` | 4 |
| `@bloxwap/smart-rpc/manta` | `MANTA_MAINNET_REGISTRY` | Manta Pacific, `eip155:169` | 4 |
| `@bloxwap/smart-rpc/metis` | `METIS_MAINNET_REGISTRY` | Metis, `eip155:1088` | 5 |
| `@bloxwap/smart-rpc/mode` | `MODE_MAINNET_REGISTRY` | Mode, `eip155:34443` | 2 |
| `@bloxwap/smart-rpc/morph` | `MORPH_MAINNET_REGISTRY` | Morph, `eip155:2818` | 4 |
| `@bloxwap/smart-rpc/mythos` | `MYTHOS_MAINNET_REGISTRY` | Mythos, `eip155:42018` | 1 |
| `@bloxwap/smart-rpc/plume` | `PLUME_MAINNET_REGISTRY` | Plume, `eip155:98866` | 2 |
| `@bloxwap/smart-rpc/ronin` | `RONIN_MAINNET_REGISTRY` | Ronin, `eip155:2020` | 3 |
| `@bloxwap/smart-rpc/shape` | `SHAPE_MAINNET_REGISTRY` | Shape, `eip155:360` | 2 |
| `@bloxwap/smart-rpc/somnia` | `SOMNIA_MAINNET_REGISTRY` | Somnia, `eip155:5031` | 3 |
| `@bloxwap/smart-rpc/soneium` | `SONEIUM_MAINNET_REGISTRY` | Soneium, `eip155:1868` | 5 |
| `@bloxwap/smart-rpc/stable` | `STABLE_MAINNET_REGISTRY` | Stable, `eip155:988` | 4 |
| `@bloxwap/smart-rpc/ton` | `TON_MAINNET_REGISTRY` | TON mainnet, `ton:mainnet` | 1 |
| `@bloxwap/smart-rpc/ton` | `TON_TESTNET_REGISTRY` | TON testnet, `ton:testnet` | 1 |
| `@bloxwap/smart-rpc/xrpl` | `XRPL_MAINNET_REGISTRY` | XRPL mainnet, `xrpl:0` | 4 |
| `@bloxwap/smart-rpc/xrpl` | `XRPL_TESTNET_REGISTRY` | XRPL testnet, `xrpl:1` | 2 |
| `@bloxwap/smart-rpc/zircuit` | `ZIRCUIT_MAINNET_REGISTRY` | Zircuit, `eip155:48900` | 2 |
| `@bloxwap/smart-rpc/zora` | `ZORA_MAINNET_REGISTRY` | Zora, `eip155:7777777` | 2 |

The corresponding `*_ENDPOINTS` exports retain the existing public APIs. Ethereum and most EVM chains export URL arrays; Solana exports endpoint configuration arrays including labels and budgets. Use a registry when its metadata must be retained.

## Provider-specific restrictions

- dRPC public endpoints exclude the six stateful filter methods documented in its [public-node rules](https://drpc.org/docs/howitworks/ratelimiting). If enabling EVM batches for a pool containing dRPC, use `batch: { batchSize: 3 }` rather than unrestricted batching. Registries that enable dRPC batches record its documented 3-item batch limit as `maxBatchSize: 3`, and most registries record its observed keyless 100-block log span as `maxLogBlockRange: 100`.
- Ethereum's Tenderly endpoint excludes `eth_getLogs`: Tenderly's [public log-result limit](https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits) can make a valid large query look like invalid parameters. Base's official RPC also excludes `eth_getLogs`, which it answers with 429.
- BNB dataseeds retain their shared provider budget, `eth_getLogs` exclusion, and BSC extension-method exclusions. Other chain-specific unsupported methods and conservative capabilities remain in their registries.
- opBNB and Mantle dRPC endpoints were removed after repeated state-read failures on 2026-11-17.
- These endpoints were removed on 2026-11-08 after repeated live checks: Celo's dRPC mainnet endpoint (intermittent `-32601` on core reads), Polygon's ZAN endpoint (rejects keyless `eth_getLogs` and throttles at about 2 requests/s), Ink's dRPC endpoint (persistent HTTP 500s), Robinhood's thirdweb endpoint (about 7 blocks stale, with 429s), Etherlink's dRPC endpoint (up to 24 blocks stale), Plasma's and Solana mainnet's Tatum endpoints (5 requests/minute keyless), and Solana testnet's Web3CDN endpoint (unreachable). Polygon QuickNode, Celo thirdweb, Ink Pocket, Robinhood GlobalStake and Plasma Tenderly replaced the first five.
- Solana's official public clusters retain conservative budgets based on the [published cluster limits](https://solana.com/docs/references/clusters). Pocket excludes `getTokenAccountsByOwner`, which its public gateway documents as unreliable. PublicNode's keyless Solana gateways exclude token-gated indexed methods (`getProgramAccounts`, `getTokenAccounts*`, `getTokenSupply`, `getTokenLargestAccounts`, `getSupply`, `getLargestAccounts`), which return `-32602` without a personal token. Pocket also excludes `getProgramAccounts`. Tatum is excluded from all keyless defaults: its [gateway restrictions](https://docs.tatum.io/docs/gateway-limits) require a paid plan for Solana balances and EVM calls. Web3CDN testnet was removed as unreachable.
- Some refusals depend on the request rather than the method, so no registry flag can express them: PublicNode answers address-less `eth_getLogs` with `-32701 Please specify an address`, Pocket refuses some log filters without an `address` or over its "deliverable ceiling" (the reason is in the JSON-RPC error `data`), and Sentio endpoints answer log ranges over 1,000 blocks with HTTP 429 and a non-JSON-RPC body. The pool classifies these as provider restrictions: the call fails over with no breaker strike or score change, and that endpoint does not lead the same request shape again for 60 seconds. The `unsupportedMethods` workarounds above remain valid; they save the round trip.
- On 2026-12-08, every default endpoint was burst-tested (8 concurrent reads) alongside newly discovered public gateways. Sentio keyless endpoints (`*.rpc.sentio.xyz`, ~46–61ms, 8/8 burst pass, `maxBatchSize: 5`, `maxLogBlockRange: 1_000`) were added across Ethereum, OP Mainnet, Base, Arbitrum, Polygon, BSC, Avalanche, Monad, Robinhood, Mantle, Plasma, Etherlink, opBNB, HyperEVM, Solana, and Tron (and promoted to #1 on X Layer). Nodies (`ethereum-public.nodies.app`, `optimism-public.nodies.app`), Tenderly (`gnosis.gateway.tenderly.co`, `mantle.gateway.tenderly.co`, `monad.gateway.tenderly.co`), OAT (`gnosis.oat.farm`), Ankr (`rpc.ankr.com/flare`), and BNB Ninicoin (`bsc-dataseed1.ninicoin.io`) replaced slower (~190–712ms) defaults. All `*.rpc.thirdweb.com` public-good endpoints were removed from defaults after failing 8-request concurrent burst tests with HTTP 429 (`0/8`–`2/8` pass).
- Sentio's HyperEVM endpoint (`hyperevm.rpc.sentio.xyz`) sets `capabilities.precompiles: false` and excludes `HYPEREVM_SAFE_METHODS`, so HyperCore read precompiles (`0x...0800-0x...08ff`) and HyperEVM extension methods automatically route to capable peers without failing on Sentio.

## Head freshness

Lag tolerance follows each chain's block, slot, or ledger cadence. A transport that declares `blockTimeMs` (or `slotTimeMs`) gets a `maxLag` of about one second of units (at least 1) and a head-growth ceiling of the production rate plus 25%. Past `maxLag`, an endpoint does not lead, race or hedge reads at the head while a fresh endpoint can serve them. Cadences come from measured on-chain block/slot intervals and network specifications across all 57 built-in chains:

| Network | Block / slot time | Default `maxLag` |
| --- | ---: | ---: |
| Robinhood Chain, Somnia | 100ms | 10 |
| Elysium | 120ms | 8 |
| Base | 200ms | 5 |
| Solana (all clusters) | 220ms slots | 5 |
| Arbitrum One, opBNB | 250ms | 4 |
| Monad | 300ms | 3 |
| Eclipse (mainnet & testnet) | 350ms slots | 3 |
| Plume | 400ms | 3 |
| BNB Smart Chain | 450ms | 2 |
| Arc, Cronos, Tempo | 500ms | 2 |
| Stable | 700ms | 1 |
| Flow EVM | 800ms | 1 |
| ApeChain, Avalanche C-Chain, Celo, Flare, HyperEVM, Ink, Katana, MegaETH, Mythos, Plasma, Unichain, X Layer, zkSync Era | 1s | 1 |
| Etherlink | 1.2s | 1 |
| Polygon, Sonic | 1.5s | 1 |
| Morph | 1.8s | 1 |
| Berachain, BOB, Boba Network, Doma, Gensyn, Linea, Mantle, Mode, OP Mainnet, Ronin, Scroll, Shape, Soneium, World Chain, Zircuit, Zora | 2s | 1 |
| Tron (all networks) | 3s | 1 |
| XRP Ledger (mainnet & testnet) | 4s ledgers | 1 |
| Gnosis (5s slots), TON (mainnet & testnet, 5s masterchain blocks) | 5s | 1 |
| Manta Pacific | 10s | 1 |
| Ethereum (12s slots), Metis | 12s | 1 |
| Bitcoin (mainnet, testnet, testnet4) | 600s | 1 |

Pass `blockTimeMs` (or `slotTimeMs` for Solana and Eclipse) to a factory to change the cadence, or `headLag: { maxLag }` to set the tolerance directly; an explicit `maxLag` always wins.

## HyperEVM ranking

HyperEVM mainnet keeps its persisted historical ranking. `packages/hyperevm/registry/mainnet.json` contains eligibility, rank, weight, and summary statistics for the eight retained sources (seven eligible); `history.json` contains only their retained rolling observations. Only eligible endpoints with positive weights enter the default pool. Fresh HyperEVM default pools use `coldStart: "ordered"` until a request-latency sample or restored score exists, then resume weighted routing. HyperEVM weights are priors (`weighting: "prior"`): each fades to neutral over the endpoint's first five live latency samples. Custom endpoint lists keep weighted startup by default; identity verification, capabilities, health, and budgets apply in both modes. Source URLs, capabilities, unsupported methods, and request budgets remain in `src/registry.ts`, so a ranking refresh cannot rewrite operator-reviewed settings. Testnet retains neutral weight 1. The live probe caps its 999-block log page at each endpoint's declared `maxLogBlockRange`, so a documented provider limit (official RPC: 50 blocks, dRPC free plan: 100) is not counted as downtime.

Rankings are refreshed separately by the weekly/manual **Rank HyperEVM registry** workflow, which opens a pull request rather than pushing to `main`. To explicitly rerun the live maintenance probe without writing, use `pnpm rank:hyperevm --dry-run`. `pnpm rank:hyperevm --fixtures <observation.json> --dry-run` replays historical fixtures without network access. Neither command is part of normal CI.

## Custom providers and free API keys

Passing `endpoints` replaces the defaults for the selected network. No credentials are embedded in the library. Obtain a free-tier key from your chosen provider and configure its URL explicitly with a budget appropriate to your plan. Do not use shared demo keys as defaults.

```ts
import { ethereum, ETHEREUM_MAINNET_REGISTRY } from "@bloxwap/smart-rpc/ethereum";
import { solana, MAINNET_ENDPOINTS } from "@bloxwap/smart-rpc/solana";

const ethereumRpc = ethereum({
  endpoints: [
    { url: process.env.ETHEREUM_RPC_URL!, label: "my-ethereum-provider", rps: 5, burst: 5 },
    ...ETHEREUM_MAINNET_REGISTRY.map(({ url, rps, burst, unsupportedMethods, capabilities }) => ({
      url, rps, burst, unsupportedMethods, capabilities,
    })),
  ],
});

const solanaRpc = solana({
  endpoints: [
    { url: process.env.SOLANA_RPC_URL!, label: "my-solana-provider", rps: 5, burst: 5 },
    ...MAINNET_ENDPOINTS,
  ],
});
```

The 5 rps example is a caller setting; use the provider's actual allowance. Passing an Ethereum URL array alone does not carry registry budgets or capabilities (archive, batch size, log span); map them from the registry as above. `budget: false` explicitly disables pool budgets, including endpoint defaults. For `hyperevm()` serving both chains, `endpoints` replaces mainnet and `testnetEndpoints` replaces testnet.

## Verify and refresh

The release-build check on 2026-11-07 passed identity and head/slot checks for **111 of 111 endpoints** across all 25 networks. It completed at 18:08:37 UTC with a 10-second request deadline and concurrency 4. This is a point-in-time result, not an uptime guarantee. The registries changed on 2026-11-08 (eight removals and five replacements, listed above), so that count predates the current registries. The 2026-11-17 release audit passed identity, head, balance, and EVM call checks for all 105 current defaults, with three samples per read method. The 2026-12-08 performance refresh passed identity, head, balance, and EVM call checks for **109 of 109 checked endpoints** (`0` failures, 3 samples per read method) alongside burst-stability verification across all 22 chain packages (including Tron).

Build first, then run the opt-in network checker from the repository root:

```sh
pnpm build
pnpm typecheck
pnpm test
pnpm check:rpcs
pnpm check:rpcs --samples 3 --state
pnpm check:rpcs --protocol solana
pnpm check:rpcs --help
```

The checker sends read-only identity and head requests against the 53 supported built registries (51 EVM chains, Solana, and Eclipse; Tron, Bitcoin, TON, and XRPL are not included—run `pnpm check:rpcs --help` for the exact list). Add `--state` for balance and EVM call access, and `--samples` for repeated latency measurements. It uses bounded timeouts, paces requests across networks by provider, and emits JSON results. Exit status is 0 when all checks pass, 1 when an endpoint fails, and 2 for invalid arguments or a missing/invalid build. Network, DNS, authentication, rate-limit, malformed-response, and chain-identity failures should be interpreted separately; a blocked local network is not evidence of a permanent provider outage.

Refresh an endpoint by reviewing its operator's current documentation, checking its network identity and head, recording source URLs and review date, and updating budgets or unsupported methods as needed. Keep the five-endpoint cap, and keep keys and transaction-only services out of default pools.
