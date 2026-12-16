import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { Provider } from "@/components/provider";
import {
  assetUrl,
  canonicalUrl,
  basePath,
  siteDescription,
  siteName,
  siteTitle,
  siteUrl,
} from "@/lib/site";
import "./global.css";

export const metadata: Metadata = {
  metadataBase: new URL(`${siteUrl}${basePath}/`),
  title: {
    default: siteTitle,
    template: `%s · ${siteName}`,
  },
  description: siteDescription,
  alternates: { canonical: "./" },
  icons: {
    icon: [{ url: assetUrl("/icon.svg"), type: "image/svg+xml" }],
  },
  openGraph: {
    images: [{ url: canonicalUrl("/og.png"), width: 1200, height: 630, alt: siteName }],
    type: "website",
    locale: "en_US",
    siteName,
    title: siteTitle,
    description: siteDescription,
    url: "./",
  },
  twitter: {
    images: [{ url: canonicalUrl("/og.png"), width: 1200, height: 630, alt: siteName }],
    card: "summary_large_image",
    site: "@bloxwap",
    title: siteTitle,
    description: siteDescription,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0a0a0a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  preload(assetUrl("/fonts/BloxwapSans.woff2"), {
    as: "font",
    type: "font/woff2",
    crossOrigin: "",
  });
  preload(assetUrl("/fonts/BloxwapMono.woff2"), {
    as: "font",
    type: "font/woff2",
    crossOrigin: "",
  });

  return (
    <html
      lang="en"
      dir="ltr"
      className="dark"
      style={{ colorScheme: "dark" }}
      suppressHydrationWarning
    >
      <head>
        <link rel="stylesheet" href={assetUrl("/bloxwap-font.css")} />
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
