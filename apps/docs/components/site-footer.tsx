import { assetUrl, repository } from "@/lib/site";

const COLUMNS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  [
    "Product",
    [
      ["Home", "https://bloxwap.com"],
      ["Web", "https://bloxwap.app"],
      ["Pro", "https://bloxwap.pro"],
      ["App", "https://bloxwap.com/#app"],
    ],
  ],
  [
    "Social",
    [
      ["X", "https://x.com/bloxwap"],
      ["Telegram", "https://t.me/bloxwap"],
      ["Discord", "https://discord.com/invite/cEfkcg6JHT"],
      ["Reddit", "https://www.reddit.com/r/Bloxwap/"],
    ],
  ],
  [
    "Open source",
    [
      ["Font", "https://bloxwap.github.io/font/"],
      ["Chart SDK", "https://bloxwap.github.io/chart/"],
      ["Hyperliquid SDK", "https://bloxwap.github.io/hyperliquid/"],
      ["SFX", "https://bloxwap.github.io/sfx/"],
      ["GitHub", "https://github.com/bloxwap"],
    ],
  ],
];

/** Bloxwap site footer: supplied brand lockup, three link columns, and the legal row. */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-grid">
        <div className="footer-brand">
          <a
            className="footer-lockup"
            href="https://bloxwap.github.io/"
            aria-label="Bloxwap on GitHub"
          >
            {/* Supplied Bloxwap artwork (brand lockups); the marks are never redrawn. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={assetUrl("/logos/bloxwap-lockup.svg")}
              alt=""
              width={151}
              height={36}
              loading="lazy"
              decoding="async"
            />
          </a>
          <p>The easiest way to trade.</p>
        </div>
        {COLUMNS.map(([title, links]) => (
          <nav className="footer-col" key={title} aria-label={title}>
            <h2>{title}</h2>
            {links.map(([label, href]) => (
              <a href={href} key={label}>
                {label}
              </a>
            ))}
          </nav>
        ))}
      </div>
      <div className="footer-base">
        <span>
          © {new Date().getFullYear()} Bloxwap, Inc. · Released under the{" "}
          <a href={`${repository}/blob/main/LICENSE`}>MIT License</a>
        </span>
        <nav className="footer-legal" aria-label="Legal">
          <a href="https://bloxwap.com/docs/terms">Terms</a>
          <span aria-hidden="true">•</span>
          <a href="https://bloxwap.github.io/privacy/">Privacy</a>
          <span aria-hidden="true">•</span>
          <a href={assetUrl("/llms.txt")}>llms.txt</a>
        </nav>
      </div>
    </footer>
  );
}
