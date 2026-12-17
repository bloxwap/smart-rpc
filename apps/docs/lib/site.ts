export const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bloxwap.github.io";
export const repository = "https://github.com/bloxwap/smart-rpc";
export const siteName = "Bloxwap Smart RPC";
export const siteTitle = "Bloxwap Smart RPC — Adaptive multi-chain JSON-RPC router";
export const siteDescription =
  "Adaptive, latency-aware multi-chain JSON-RPC routing across 57 chains (EVM, SVM, Tron, Bitcoin, TON, and XRPL) with zero-config public defaults, bounded caching, in-flight coalescing, racing, and circuit breakers.";
export const productName = "Smart RPC";
export const packageName = "@bloxwap/smart-rpc";
export const packageVersion = "0.10.0";

/** Prefix static asset paths with basePath. Next.js <Link> applies basePath automatically. */
export function assetUrl(path: string): string {
  return `${basePath}${path}`;
}

/** Build a canonical absolute URL under the configured siteUrl + basePath. */
export function canonicalUrl(path: string): string {
  return `${siteUrl}${basePath}${path}`;
}
