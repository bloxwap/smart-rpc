"use client";

import dynamic from "next/dynamic";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";

const StaticSearch = dynamic(() => import("./search"), { ssr: false });

/** Dark only, matching all Bloxwap docs sites, with static search at /search.json. */
export function Provider({ children }: { children: ReactNode }) {
  return (
    <RootProvider
      theme={{ enabled: false }}
      search={{ SearchDialog: StaticSearch, preload: false }}
    >
      {children}
    </RootProvider>
  );
}
