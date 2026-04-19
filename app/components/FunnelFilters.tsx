"use client";

import type { FunnelPeriod } from "@/lib/funnel";

// Simple horizontal toggle for the /funnel page period filter.
// MarketFilter is handled separately (global banner + per-page toggle already
// exist) — this only covers the time window.
const OPTIONS: Array<{ key: FunnelPeriod; label: string }> = [
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "90d", label: "90d" },
  { key: "all", label: "All time" },
];

export default function FunnelFilters({
  value,
  onChange,
}: {
  value: FunnelPeriod;
  onChange: (v: FunnelPeriod) => void;
}) {
  return (
    <div
      className="inline-flex items-center rounded-md border border-gray-200 bg-white p-0.5 text-xs"
      role="tablist"
      aria-label="Funnel period filter"
    >
      {OPTIONS.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.key)}
            className={`rounded px-2.5 py-1 font-medium transition ${
              active
                ? "bg-gray-900 text-white"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
