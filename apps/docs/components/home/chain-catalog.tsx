"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRightIcon } from "@/components/icons";
import { CHAIN_COUNTS, CHAINS, FAMILY_LABELS, type ChainFamily } from "@/lib/chains";

type FamilyFilter = "all" | ChainFamily;

const FILTERS: readonly { value: FamilyFilter; label: string; count: number }[] = [
  { value: "all", label: "All", count: CHAIN_COUNTS.all },
  { value: "evm", label: "EVM", count: CHAIN_COUNTS.evm },
  { value: "solana", label: "SVM", count: CHAIN_COUNTS.solana },
  { value: "tron", label: "Tron", count: CHAIN_COUNTS.tron },
  { value: "bitcoin", label: "Bitcoin", count: CHAIN_COUNTS.bitcoin },
  { value: "ton", label: "TON", count: CHAIN_COUNTS.ton },
  { value: "xrpl", label: "XRPL", count: CHAIN_COUNTS.xrpl },
];

const FAMILY_TONE: Record<ChainFamily, "info" | "positive" | "negative"> = {
  evm: "info",
  solana: "positive",
  tron: "negative",
  bitcoin: "positive",
  ton: "info",
  xrpl: "info",
};

export function ChainCatalog() {
  const [filter, setFilter] = useState<FamilyFilter>("all");
  const visible = filter === "all" ? CHAINS : CHAINS.filter((chain) => chain.family === filter);

  return (
    <div>
      <div className="chain-toolbar">
        <div className="chips" role="group" aria-label="Filter transports by chain family">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className="chip"
              aria-pressed={filter === item.value}
              onClick={() => setFilter(item.value)}
            >
              {item.label} <small>{item.count}</small>
            </button>
          ))}
        </div>
        <p className="chain-count-note" role="status">
          Showing {visible.length} of {CHAINS.length} built-in transports
        </p>
      </div>

      <div className="chain-grid">
        {visible.map((chain) => (
          <Link href={chain.href} key={chain.slug} className="chain-card">
            <div className="chain-card-top">
              <h3 className="chain-name">{chain.name}</h3>
              <span className="hig-badge" data-tone={FAMILY_TONE[chain.family]}>
                {FAMILY_LABELS[chain.family]}
              </span>
            </div>
            <div className="chain-caip">
              <span>{chain.caip2}</span>
              {chain.networks && <span className="chain-networks">{chain.networks}</span>}
            </div>
            <div className="chain-card-foot">
              <span className="chain-subpath">{chain.subpath}</span>
              <ArrowRightIcon className="chain-arrow" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
