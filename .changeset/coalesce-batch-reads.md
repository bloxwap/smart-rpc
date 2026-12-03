---
"@bloxwap/smart-rpc": patch
---

Coalesce duplicate safe reads within each batch and recognize Solana signature status and address history lookups as safe reads. Cached latest reads now check the endpoint heads once, and immutable hits skip that check.
