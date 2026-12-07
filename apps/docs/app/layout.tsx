import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { Provider } from "@/components/provider";
import { assetUrl, basePath, siteUrl } from "@/lib/site";
import "./global.css";

export const metadata: Metadata = {
  metadataBase: new URL(`${siteUrl}${basePath}/`),
  title: {
    default: "Bloxwap Smart RPC — Adaptive multi-chain JSON-RPC router",
    template: "%s · Smart RPC",
  },
  description:
    "Adaptive, latency-aware multi-chain JSON-RPC routing across 22 chains (EVM, Solana & Tron) with zero-config public defaults, bounded caching, in-flight coalescing, racing, and circuit breakers.",
  icons: { icon: assetUrl("/icon.svg") },
};

export const viewport: Viewport = {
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
    <html lang="en" suppressHydrationWarning className="dark">
      <head>
        <link rel="stylesheet" href={assetUrl("/bloxwap-font.css")} />
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
