"use client";

import { useRef } from "react";
import { useDocsSearch } from "fumadocs-core/search/client";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SharedProps,
} from "fumadocs-ui/components/dialog/search";
import { assetUrl } from "@/lib/site";

const searchClient = staticClient({ from: assetUrl("/search.json") });

function NoResults() {
  return (
    <div className="search-state" role="status">
      <div className="search-empty">
        <strong>No matching pages</strong>
        <p>
          Try a chain name such as ethereum or solana, a method such as eth_getLogs, or a topic
          such as caching.
        </p>
      </div>
    </div>
  );
}

export default function StaticSearch(props: SharedProps) {
  const openerRef = useRef<HTMLElement | null>(null);
  const { search, setSearch, query } = useDocsSearch({
    client: searchClient,
  });
  const items = query.data === "empty" ? null : query.data;

  return (
    <SearchDialog
      search={search}
      onSearchChange={setSearch}
      isLoading={query.isLoading}
      {...props}
    >
      <SearchDialogOverlay className="search-overlay" />
      <SearchDialogContent
        className="search-dialog"
        aria-busy={query.isLoading || undefined}
        onOpenAutoFocus={() => {
          openerRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          if (openerRef.current?.isConnected) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <SearchDialogHeader className="search-header">
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search documentation" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <span className="hig-sr-only" role="status">
          {query.isLoading ? "Searching documentation…" : ""}
        </span>
        {query.error ? (
          <div className="search-state">
            <div className="search-error" role="alert">
              <strong>Search is unavailable</strong>
              <p>
                Use the documentation navigation, or open{" "}
                <a href={assetUrl("/llms.txt")}>llms.txt</a> for a plain list of pages.
              </p>
            </div>
          </div>
        ) : (
          <>
            {query.isLoading && !items && (
              <p className="search-loading" aria-hidden="true">
                Searching documentation…
              </p>
            )}
            <SearchDialogList className="search-results" items={items} Empty={NoResults} />
          </>
        )}
      </SearchDialogContent>
    </SearchDialog>
  );
}
