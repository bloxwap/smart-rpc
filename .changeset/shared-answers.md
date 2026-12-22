---
"@bloxwap/smart-rpc": patch
---

Process large shared responses once, and keep cache eviction fast at any size.

- **Concurrent identical reads**: when many callers wait on the same uncached block or `eth_getLogs` response, the cache now ingests it once instead of once per caller. In local benchmarks with 100 callers, CPU time fell about 9x for a block with 200 full transactions and about 3.6x for a 1,000-log query. Single requests and cache hits are unchanged.
- **Cache eviction**: evicting the oldest entry now takes constant time instead of slowing down as the cache grows.
- **Fix**: a caller that modifies its result can no longer change what later cache hits return when several callers shared the response.
- **HyperEVM**: refreshed the public RPC rankings.
