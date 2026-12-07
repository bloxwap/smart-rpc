export const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bloxwap.github.io";
export const repository = "https://github.com/bloxwap/smart-rpc";
export const productName = "Smart RPC";
export const packageName = "@bloxwap/smart-rpc";
export const packageVersion = "0.6.1";

/** Prefix static asset paths with basePath. Next.js <Link> applies basePath automatically. */
export function assetUrl(path: string): string {
  return `${basePath}${path}`;
}
