import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";
import { ArrowUpRightIcon } from "@/components/icons";
import { baseOptions } from "@/lib/layout.shared";
import { assetUrl } from "@/lib/site";
import { source } from "@/lib/source";

export default function Layout({ children }: { children: ReactNode }) {
  const { links: _links, ...options } = baseOptions();
  void _links;
  return (
    <DocsLayout
      {...options}
      tree={source.pageTree}
      sidebar={{
        defaultOpenLevel: 1,
        footer: (
          <div className="docs-sidebar-footer" key="sidebar-footer">
            <a href={assetUrl("/#transports")} className="docs-app-link">
              All 22 chain transports <ArrowUpRightIcon />
            </a>
          </div>
        ),
      }}
    >
      {children}
    </DocsLayout>
  );
}
