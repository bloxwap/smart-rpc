"use client";

import dynamic from "next/dynamic";
import { RootProvider } from "fumadocs-ui/provider/next";
import { useState, type ReactNode } from "react";
import type { SharedProps } from "fumadocs-ui/components/dialog/search";

const StaticSearch = dynamic(() => import("./search"), { ssr: false });

/** Load the static search index and dialog chunk only once the user opens search. */
function LazySearch(props: SharedProps) {
  const [mounted, setMounted] = useState(false);
  if (props.open && !mounted) setMounted(true);
  if (!mounted) return null;
  return <StaticSearch {...props} />;
}

/** Dark only, matching all Bloxwap docs sites, with static search at /search.json. */
export function Provider({ children }: { children: ReactNode }) {
  return (
    <RootProvider theme={{ forcedTheme: "dark" }} search={{ SearchDialog: LazySearch }}>
      {children}
    </RootProvider>
  );
}
