---
"@bloxwap/smart-rpc": patch
---

Security audit fixes and dependency updates:

- Reject path traversal, dot-segments, percent-encoding, query/fragment injection, and non-canonical aliases in Tron native HTTP API and Bitcoin Esplora REST routing, `RequestScope` enforcement, and caching.
- Block HTTP redirects (`redirect: "error"` plus 3xx response rejection) across all runtime HTTP RPC clients to prevent redirect-based SSRF and cross-origin custom header leakage.
- Enforce bounded streaming HTTP response buffering (`maxResponseBytes`, default 16 MiB) across all runtime HTTP RPC clients.
- Harden secret URL and credential redaction across HTTP and WebSocket transports (including automatic redaction of userinfo/query URLs, normalized `fetchUrl` variants, viem error properties, `data`, `stack`, `DOMException`, and `cause` chains).
- Enforce `PoolShareScope` credential and policy isolation (`credentials` and `shareId`) in Bitcoin, TON, and XRPL transports.
- Guard WebSocket `newHeads` forwarding and `observeHead()` against forged block height outliers, bound per-method scoreboard and learned-unsupported maps, and use cryptographically random 128-bit bounded/expiring stateful filter handles.
- Add peer-median head-outlier rejection and mass-disqualification rewrite safeguards to the HyperEVM registry ranker.
- Update `viem` to `^2.58.15` and compatible workspace dependencies.
