import type { Metadata } from "next";
import Link from "next/link";
import { HomeLayout } from "@/components/home-layout";
import { ArrowRightIcon } from "@/components/icons";
import { SiteFooter } from "@/components/site-footer";
import { assetUrl } from "@/lib/site";

export const metadata: Metadata = {
  title: "Page not found",
  description:
    "The requested documentation page does not exist. Open the documentation or use one of the site indexes.",
  robots: { index: false },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export default function NotFound() {
  return (
    <HomeLayout>
      <main id="main-content" className="not-found" tabIndex={-1}>
        <p className="eyebrow">404 / -32601</p>
        <h1>Route not found.</h1>
        <p>
          The page or transport route you requested does not exist on this site. It may have moved,
          or the URL may be mistyped. Head back to the documentation, or explore all 22 supported
          chains on the home page.
        </p>
        <Link href="/docs/" className="hig-button btn" data-intent="primary">
          Open documentation <ArrowRightIcon />
        </Link>
        <nav className="not-found-links" aria-label="Site indexes">
          <a href={assetUrl("/")}>Home</a>
          <a href={assetUrl("/docs/")}>Documentation</a>
          <a href={assetUrl("/llms.txt")}>llms.txt</a>
          <a href={assetUrl("/sitemap.xml")}>Sitemap</a>
        </nav>
      </main>
      <SiteFooter />
    </HomeLayout>
  );
}
