/**
 * Verified offline core throughput, router dispatch, scaling, and tree-shaken bundle metrics
 * rendered on the landing page showcase. Reproduced offline with `pnpm bench` on Node 24.
 */

export interface CoreThroughputMetric {
  readonly scenario: "plan" | "cache-mixed" | "cache" | "logs" | "logs-cache" | "router";
  readonly label: string;
  readonly detail: string;
  readonly opsPerSec: number;
  readonly display: string;
  readonly unit: string;
  /** Verified relative gain against the pre-optimization baseline on the same host. */
  readonly delta?: string;
}

export interface BundleSizeMetric {
  readonly entry: string;
  readonly label: string;
  readonly minifiedKb: number;
  readonly gzipKb: number;
  readonly note: string;
}

export interface RoutingHighlight {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

export const BENCHMARK_META = {
  runtime: "Node.js 24 · darwin/arm64",
  packageVersion: "0.6.1",
  command: "pnpm bench",
  footnote: "Offline esbuild ESM minified + gzip-9 bundles (viem externalized); shared core dist chunk 184.5 kB raw / 44.9 kB gzip.",
} as const;

export const CORE_THROUGHPUT: readonly CoreThroughputMetric[] = [
  {
    scenario: "plan",
    label: "EVM cache-plan generation",
    detail: "Single-thread canonical hex & block-tag planning (13.6M @ 4T)",
    opsPerSec: 4_478_226,
    display: "4.48M",
    unit: "ops/s",
    delta: "+97.7%",
  },
  {
    scenario: "cache",
    label: "Hot-key cache hit",
    detail: "Freshness-bounded read hit path (7.6M @ 4T)",
    opsPerSec: 2_170_204,
    display: "2.17M",
    unit: "ops/s",
    delta: "+54.3%",
  },
  {
    scenario: "cache-mixed",
    label: "64 rotating cache keys",
    detail: "Bounded LRU lookup across mixed read traffic (6.6M @ 4T)",
    opsPerSec: 1_764_884,
    display: "1.76M",
    unit: "ops/s",
    delta: "+56.8%",
  },
  {
    scenario: "router",
    label: "Router + pool cache hit",
    detail: "Full createSmartRpc() repeat round-trip (0.90 µs/op)",
    opsPerSec: 1_110_959,
    display: "1.11M",
    unit: "ops/s",
    delta: "+35.7%",
  },
  {
    scenario: "logs-cache",
    label: "Cached 1,000-log slice",
    detail: "Isolated copy through bounded ReadCache (65.7K @ 4T)",
    opsPerSec: 17_856,
    display: "17.9K",
    unit: "ops/s",
    delta: "+121%",
  },
  {
    scenario: "logs",
    label: "Rolling LogIndex slice",
    detail: "Direct binary-search slice over indexed blocks (71.1K @ 4T)",
    opsPerSec: 17_772,
    display: "17.8K",
    unit: "ops/s",
    delta: "+96.3%",
  },
] as const;

export const BUNDLE_SIZES: readonly BundleSizeMetric[] = [
  {
    entry: "@bloxwap/smart-rpc/solana",
    label: "Core + Solana",
    minifiedKb: 87.2,
    gzipKb: 29.5,
    note: "Native fetch, zero viem, zero EVM log-index/pinning (−10.2% gzip)",
  },
  {
    entry: "@bloxwap/smart-rpc",
    label: "Root core & router",
    minifiedKb: 96.5,
    gzipKb: 32.2,
    note: "Router, pool & providers; zero chain transports (−3.7% gzip)",
  },
  {
    entry: "@bloxwap/smart-rpc/tron",
    label: "Core + Tron",
    minifiedKb: 98.6,
    gzipKb: 32.4,
    note: "Native /wallet/* HTTP + /jsonrpc, zero viem (−6.2% gzip)",
  },
  {
    entry: "@bloxwap/smart-rpc/base",
    label: "Core + Base (EVM)",
    minifiedKb: 113.2,
    gzipKb: 37.3,
    note: "Core + EVM engine + Base registry (shared EVM chunk across chains)",
  },
] as const;

export const ROUTING_HIGHLIGHTS: readonly RoutingHighlight[] = [
  {
    label: "Error classification",
    value: "83.0×",
    detail: "4.12M ops/s across pool failover, rate-limit, and restriction checks via WeakMap memoization",
  },
  {
    label: "50-endpoint P2C pick",
    value: "48.1×",
    detail: "1.69M ops/s with interval-cached head snapshots and single-pass tiered candidate selection",
  },
  {
    label: "LogIndex ingestion",
    value: "4.9×",
    detail: "1,586 ops/s 2,000-log ingest and 41.2K ops/s tail-merge with compiled filters and lazy fingerprints",
  },
] as const;
