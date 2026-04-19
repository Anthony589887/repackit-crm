"use client";

import { useMemo } from "react";
import { MARKET_LABELS, type TargetMarket } from "@/lib/markets";
import MarketFilter, {
  ALL_SURFACE,
  MARKET_FLAG,
  MARKET_SURFACE,
  useMarketFilter,
} from "./MarketFilter";

// Full-width, coloured banner that sits under the nav and makes the active
// market unmistakable. The goal: you should never have to look at the toggle
// to know if you're in FR, US, or ROW.
export default function MarketBanner({
  counts,
}: {
  counts: Record<TargetMarket, number> & { total: number };
}) {
  const { value: market, setValue: setMarket, ready } = useMarketFilter("fr");

  // Pick the colour scheme + active count + label based on the current
  // selection.
  const surface = useMemo(() => {
    if (market === "all") return ALL_SURFACE;
    return MARKET_SURFACE[market];
  }, [market]);

  const scopeLabel =
    market === "all" ? "All markets" : MARKET_LABELS[market];

  const scopeCount =
    market === "all" ? counts.total : counts[market];

  // Pre-hydration: render a neutral placeholder to avoid flashing "All" then
  // snapping to "France" once localStorage loads.
  if (!ready) {
    return (
      <div className="border-b border-gray-200 bg-gray-50 px-6 py-2">
        <div className="mx-auto flex h-6 max-w-7xl items-center">
          <div className="h-4 w-48 animate-pulse rounded bg-gray-200" />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`border-b ${surface.border} ${surface.bg} ${surface.text} px-6 py-2`}
      role="region"
      aria-label="Active market scope"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-xs uppercase tracking-wide opacity-70">
          Working on
        </span>
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <span aria-hidden="true" className="text-base leading-none">
            {MARKET_FLAG[market]}
          </span>
          <span>{scopeLabel}</span>
        </span>
        <span className="text-sm opacity-75">
          · {scopeCount} lead{scopeCount === 1 ? "" : "s"}
        </span>
        {market === "all" && (
          <span className="text-xs opacity-60">
            (FR {counts.fr} · US {counts.us} · ROW {counts.row})
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs opacity-60">Switch market →</span>
          <MarketFilter value={market} onChange={setMarket} />
        </div>
      </div>
    </div>
  );
}
