---
"@bloxwap/smart-rpc": patch
---

Repository health sweep covering crash hardening, bundle reduction, and dead-code cleanup:

- Harden JSON-RPC parsers (`ethereum`, `solana`, `tron`, `bitcoin`, `ton`, `xrpl`) against malformed HTTP 200 HTML/JSON payloads, spec-tolerant `error: null` replies with results, `id: null` error preservation, `Retry-After` header propagation, and strict `http:`/`https:` endpoint URL validation.
- Harden core error redaction, routing, scoring, budgets, caching, coalescing, warmstart, `PoolShareScope`, `WebSocketPool`, `requestLogs`, `supportsEvmRequest`, and HyperEVM ranking against shared-DAG secret leaks, `__proto__` collisions, quadratic ReDoS, `NaN`/`Infinity` poisoning, throwing getters/Proxies, cyclic/BigInt fingerprints, and post-close warmstart races.
- Reduce published package size and tree-shaken bundles by separating runtime endpoints from documentation provenance metadata, dropping published sourcemaps, and tightening declaration types across chain registries.
- Remove unused internal helpers and dead fallback branches while keeping 100% test coverage.
