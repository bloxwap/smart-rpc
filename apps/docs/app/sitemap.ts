import type { MetadataRoute } from "next";
import { canonicalUrl } from "@/lib/site";
import { source } from "@/lib/source";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const paths = ["/", ...source.getPages().map((page) => `${page.url}/`)];
  return paths.map((path) => ({
    url: canonicalUrl(path),
    lastModified,
  }));
}
