"use client";

import { useEffect } from "react";
import { MARKET_LABELS } from "@/lib/markets";
import { useMarketFilter } from "./MarketFilter";

// Renders the page's <h1> with " — <market>" appended, and keeps
// document.title in sync so the browser tab also reflects the scope.
export default function PageTitle({
  base,
  subtitle,
}: {
  base: string;
  subtitle?: string;
}) {
  const { value: market, ready } = useMarketFilter("fr");

  const scope =
    market === "all" ? "All markets" : MARKET_LABELS[market];

  useEffect(() => {
    if (!ready) return;
    document.title = `${base} — ${scope} · RepackIt CRM`;
  }, [base, scope, ready]);

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900">
        {base}
        <span className="ml-2 text-gray-400">— {scope}</span>
      </h1>
      {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
    </div>
  );
}
