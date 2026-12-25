import Link from "next/link";
import { ArrowRightIcon } from "@/components/icons";
import {
  BENCHMARK_META,
  BUNDLE_SIZES,
  CORE_THROUGHPUT,
  ROUTING_HIGHLIGHTS,
} from "@/lib/benchmarks";

export function BenchmarkShowcase() {
  const maxOps = Math.max(...CORE_THROUGHPUT.map((item) => item.opsPerSec));

  return (
    <div>
      <div className="bench-grid">
        <div className="bench-card">
          <div className="bench-card-head">
            <h3>Core throughput</h3>
            <span className="mono-label">{BENCHMARK_META.runtime}</span>
          </div>

          <ul className="bench-rows" role="list">
            {CORE_THROUGHPUT.map((item) => {
              // Logarithmic fill keeps both 1.68M cache-plan ops/s and 9.8K 1,000-log slices legible.
              const fill = Math.max(
                14,
                Math.round((Math.log10(item.opsPerSec + 1) / Math.log10(maxOps + 1)) * 100),
              );
              return (
                <li className="bench-row" key={item.scenario}>
                  <div className="bench-row-top">
                    <div className="bench-row-label">
                      <strong>{item.label}</strong>
                      <span>{item.detail}</span>
                    </div>
                    <div className="bench-metric">
                      <strong>{item.display}</strong>
                      <small>{item.unit}</small>
                      {item.delta && <span className="bench-delta">{item.delta}</span>}
                    </div>
                  </div>
                  <div className="bench-bar" aria-hidden="true">
                    <i style={{ width: `${fill}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="bench-foot">
            <span>
              Reproduce locally with <code>{BENCHMARK_META.command}</code>
            </span>
          </div>
        </div>

        <div className="bench-card">
          <div className="bench-card-head">
            <h3>Tree-shaken bundle sizes</h3>
            <span className="mono-label">ESM · GZIP · v{BENCHMARK_META.packageVersion}</span>
          </div>

          <ul className="bench-bundle-list">
            {BUNDLE_SIZES.map((bundle) => (
              <li className="bench-bundle-item" key={bundle.entry}>
                <div className="bench-bundle-meta">
                  <code>{bundle.entry}</code>
                  <span>{bundle.note}</span>
                </div>
                <div className="bench-bundle-size">
                  <strong>{bundle.gzipKb.toFixed(1)} kB</strong>
                  <span>{bundle.minifiedKb.toFixed(1)} kB min</span>
                </div>
              </li>
            ))}
          </ul>

          <div className="bench-foot">
            <span>{BENCHMARK_META.footnote}</span>
            <Link href="/docs/benchmarks" className="hig-button btn btn--sm" data-intent="secondary">
              Full methodology <ArrowRightIcon />
            </Link>
          </div>
        </div>
      </div>

      <div className="bench-highlights">
        {ROUTING_HIGHLIGHTS.map((highlight) => (
          <div className="bench-highlight" key={highlight.label}>
            <strong>{highlight.value}</strong>
            <span>{highlight.label}</span>
            <p>{highlight.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
