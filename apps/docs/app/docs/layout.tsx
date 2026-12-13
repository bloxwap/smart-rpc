import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";
import { ArrowUpRightIcon } from "@/components/icons";
import { baseOptions } from "@/lib/layout.shared";
import { assetUrl, packageVersion } from "@/lib/site";
import { source } from "@/lib/source";

export default function Layout({ children }: { children: ReactNode }) {
  const { links: _links, ...options } = baseOptions();
  void _links;
  return (
    <DocsLayout
      {...options}
      tree={source.getPageTree()}
      sidebar={{
        defaultOpenLevel: 1,
        footer: (
          <div className="docs-sidebar-footer" key="sidebar-footer">
            <a href={assetUrl("/#transports")} className="docs-app-link">
              All 22 chain transports <ArrowUpRightIcon />
            </a>
            <p className="docs-version">v{packageVersion}</p>
            <div className="docs-sidebar-links">
              <a href="https://bloxwap.github.io/">Bloxwap</a>
              <a href="https://bloxwap.github.io/privacy/">Privacy</a>
              <a href={assetUrl("/llms.txt")}>llms.txt</a>
            </div>
          </div>
        ),
      }}
    >
      {children}
    </DocsLayout>
  );
}
