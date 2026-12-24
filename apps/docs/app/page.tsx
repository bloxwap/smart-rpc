import Link from "next/link";
import { HomeLayout } from "@/components/home-layout";
import { ArrowRightIcon } from "@/components/icons";
import { BenchmarkShowcase } from "@/components/home/benchmark-showcase";
import { ChainCatalog } from "@/components/home/chain-catalog";
import { HeroCode } from "@/components/home/hero-code";
import { InstallCommand } from "@/components/home/install-command";
import { SiteFooter } from "@/components/site-footer";
import { CHAIN_COUNTS } from "@/lib/chains";
import { packageVersion } from "@/lib/site";

const STATS = [
  { label: "Built-in chains", value: String(CHAIN_COUNTS.all), sub: "Tree-shakeable subpaths" },
  { label: "Chain families", value: "6", sub: "EVM · SVM · Tron · Bitcoin · TON · XRPL" },
  { label: "Public defaults", value: "0 config", sub: "Keyed providers optional" },
  { label: "Test coverage", value: "100%", sub: "Deterministic CI suite" },
] as const;

const ARCHITECTURE = [
  {
    number: "01",
    title: "Latency-Aware Racing",
    body: "Scores every endpoint with global and per-method EWMA plus tail latency, samples candidates via power-of-two choices, and races safe reads across the top two nodes—releasing losers to keep sockets warm and score their latency while caller aborts and hedges cancel upstream requests.",
    tags: ["per-method EWMA", "P2C selection", "top-2 racing", "warm sockets"],
  },
  {
    number: "02",
    title: "Bounded Caching & LogIndex",
    body: "Canonicalizes hex quantities and block tags into freshness-bounded read caches with hot-key background refresh, plus a rolling eth_getLogs index with binary search and reorg invalidation.",
    tags: ["canonical keys", "hot-key refresh", "rolling LogIndex", "reorg safe"],
  },
  {
    number: "03",
    title: "In-Flight Coalescing",
    body: "Deduplicates identical concurrent safe reads into a single upstream request and shares learned latency scores, caches, budgets, and identity verifications across equivalent pools.",
    tags: ["singleflight", "scoped sharing", "viem adapter", "warm snapshots"],
  },
  {
    number: "04",
    title: "Circuit Breakers & Identity Checks",
    body: "Verifies chain identity (eth_chainId, genesis hash, zero-state root hash, or network ID) before routing traffic, enforces endpoint and provider-group token buckets, honors Retry-After cooldowns, and quarantines failing or mismatched nodes.",
    tags: ["identity quarantine", "token buckets", "Retry-After", "exponential cooldown"],
  },
] as const;

const GUIDES = [
  [
    "/docs/quick-start/",
    "01",
    "Quick start",
    "Install, register transports, and send your first multi-chain request.",
  ],
  [
    "/docs/transports/",
    "02",
    "Transports",
    "All 57 built-in chains, CAIP-2 IDs, capabilities, and custom pools.",
  ],
  [
    "/docs/configuration/",
    "03",
    "Configuration",
    "Caching, racing, budgets, keyed providers, and warm-start snapshots.",
  ],
  [
    "/docs/benchmarks/",
    "04",
    "Benchmarks",
    "Offline core throughput, router scaling, and live RPC comparisons.",
  ],
] as const;

export default function HomePage() {
  return (
    <HomeLayout>
      <main className="home" id="main-content" tabIndex={-1}>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-grid">
            <div className="hero-copy">
              <p className="eyebrow">
                <span className="status-dot" aria-hidden="true" />
                Open source · MIT · v{packageVersion}
              </p>
              <h1 id="hero-title">
                Multiple chains.
                <br />
                <span>One router.</span>
              </h1>
              <p className="hero-description">Route requests across EVM, SVM, Tron, Bitcoin, TON, and XRPL. Smart RPC learns which endpoints respond fastest and switches providers when one slows down.</p>
              <div className="hero-actions">
                <Link href="/docs/" className="hig-button btn" data-intent="primary">
                  Explore docs <ArrowRightIcon />
                </Link>
                <Link href="/docs/quick-start/" className="hig-button btn" data-intent="secondary">
                  Quick start
                </Link>
              </div>
              <InstallCommand />
            </div>
            <HeroCode />
          </div>

          <dl className="stats" aria-label="Package highlights">
            {STATS.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
                <span className="stats-sub">{item.sub}</span>
              </div>
            ))}
          </dl>
        </section>

        <section className="section" id="architecture" aria-labelledby="arch-title">
          <header className="sec-head">
            <p className="eyebrow">01 — Architecture &amp; routing</p>
            <h2 id="arch-title">How requests find a faster route.</h2>
            <p className="lede">
              Public and dedicated RPC nodes slow down, lag behind head, and rate-limit without
              warning. Smart RPC handles every failure mode in one shared core pool.
            </p>
          </header>
          <div className="arch-grid">
            {ARCHITECTURE.map((item) => (
              <article className="arch-card" key={item.number}>
                <span className="feature-number">{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <div className="arch-tags">
                  {item.tags.map((tag) => (
                    <span className="arch-tag" key={tag}>
                      {tag}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="section" id="transports" aria-labelledby="chains-title">
          <header className="sec-head">
            <p className="eyebrow">02 — Supported chains</p>
            <h2 id="chains-title">{CHAIN_COUNTS.all} chains in one package.</h2>
            <p className="lede">
              Import only the subpaths your app needs—like <code>@bloxwap/smart-rpc/base</code> or{" "}
              <code>@bloxwap/smart-rpc/solana</code>. Every transport verifies chain identity and
              ships with live-audited defaults.
            </p>
          </header>
          <ChainCatalog />
        </section>

        <section className="section" id="benchmarks" aria-labelledby="bench-title">
          <header className="sec-head">
            <p className="eyebrow">03 — Performance benchmarks</p>
            <h2 id="bench-title">Measured in ops/sec and gzipped bytes.</h2>
            <p className="lede">
              Reproducible offline CPU benchmarks for cache planning, LRU lookups, and rolling log
              indexes—paired with tree-shaken ESM bundle budgets.
            </p>
          </header>
          <BenchmarkShowcase />
        </section>

        <section className="start-grid" aria-labelledby="docs-title">
          <div>
            <p className="eyebrow">Documentation</p>
            <h2 id="docs-title">
              From one subpath
              <br />
              to a multi-chain router.
            </h2>
            <p>
              Install the package, inspect every chain&apos;s verified capabilities, tune caching
              and provider budgets, or reproduce the benchmark suite locally.
            </p>
          </div>
          <div className="guide-links">
            {GUIDES.map(([href, number, title, description]) => (
              <Link href={href} key={href}>
                <span>{number}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
                <ArrowRightIcon />
              </Link>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </HomeLayout>
  );
}
