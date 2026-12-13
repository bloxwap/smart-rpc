---
"@bloxwap/smart-rpc": minor
---

Reduce cold-start latency across all 22 transports.

- Use `pool.warmup({ maxEndpoints: 2, waitFor: "first" })` to continue after the first matching chain identity. Other checks finish in the background. The default remains `"all"`.
- A provider that finishes verification while a safe read is pending can fill an open race slot. This can cost an additional read within the configured race width and budgets. Set `race: false` to opt out.
- EVM HTTP pools use a native JSON-RPC client and load viem on demand for WebSockets. With `batch: "auto"`, eligible endpoints can verify identity and report a head in one HTTP POST during `probe()`. Both RPC items count toward provider budgets, and the pool discards unverified heads.
- Reduce work in endpoint scoring, cache lookups, coalescing, log indexing, and Solana and Tron method checks. Reuse verified identity results for eligible identity reads and skip redundant background head probes.
