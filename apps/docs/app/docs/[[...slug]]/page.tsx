import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  EditOnGitHub,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ComponentProps } from "react";
import { SiteFooter } from "@/components/site-footer";
import { canonicalUrl, repository, siteDescription, siteName } from "@/lib/site";
import { source } from "@/lib/source";
import { getMDXComponents } from "@/mdx-components";

function createDocsLink(page: NonNullable<ReturnType<typeof source.getPage>>) {
  const RelativeLink = createRelativeLink(source, page);
  return function DocsRelativeLink({ href, ...props }: ComponentProps<typeof RelativeLink>) {
    if (
      href &&
      !href.startsWith("/") &&
      !href.startsWith("#") &&
      !/^[a-z][a-z0-9+.-]*:/i.test(href)
    ) {
      const [rawPath = "", hash] = href.split("#", 2);
      const prefixed =
        rawPath.startsWith("./") || rawPath.startsWith("../") ? rawPath : `./${rawPath}`;
      const candidates = /\.(?:mdx?)$/i.test(prefixed)
        ? [prefixed]
        : [prefixed, `${prefixed}.mdx`, `${prefixed}.md`];
      for (const candidate of candidates) {
        const input = hash ? `${candidate}#${hash}` : candidate;
        const resolved = source.resolveHref(input, page);
        if (resolved !== input) {
          return <RelativeLink href={resolved} {...props} />;
        }
      }
    }
    return <RelativeLink href={href} {...props} />;
  };
}

export default async function Page(props: { params: Promise<{ slug?: string[] }> }) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      footer={{ className: "page-nav", children: <SiteFooter /> }}
    >
      <DocsTitle id="main-content" tabIndex={-1}>
        {page.data.title}
      </DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX components={getMDXComponents({ a: createDocsLink(page) })} />
      </DocsBody>
      <EditOnGitHub
        className="edit-on-github"
        href={`${repository}/edit/main/apps/docs/content/docs/${page.path}`}
      />
    </DocsPage>
  );
}

export function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>;
}): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const title = `${page.data.title} · ${siteName}`;
  const description = page.data.description ?? siteDescription;
  const canonical = canonicalUrl(`${page.url}/`);

  return {
    title: page.data.title,
    description,
    alternates: { canonical },
    openGraph: {
      images: [{ url: canonicalUrl("/og.png"), width: 1200, height: 630, alt: siteName }],
      type: "website",
      locale: "en_US",
      siteName,
      title,
      description,
      url: canonical,
    },
    twitter: {
      images: [{ url: canonicalUrl("/og.png"), width: 1200, height: 630, alt: siteName }],
      card: "summary_large_image",
      site: "@bloxwap",
      title,
      description,
    },
  };
}
