"use client";

import { useEffect, useState, useCallback } from "react";
import { MARKET_LABELS, type TargetMarket } from "@/lib/markets";

export type MarketFilterValue = TargetMarket | "all";
const STORAGE_KEY = "repackit_market_filter";
// Custom in-tab broadcast so every useMarketFilter() instance stays in sync.
// (The native `storage` event only fires cross-tab.)
const SYNC_EVENT = "repackit_market_filter_change";
const VALID: MarketFilterValue[] = ["all", "fr", "us", "row"];

function isValid(x: string | null): x is MarketFilterValue {
  return x !== null && (VALID as string[]).includes(x);
}

// Reads & writes the market filter to localStorage. Default = 'fr' to match
// the current go-to-market priority (FR-first).
// Returns a `ready` flag so consumers can defer rendering market-scoped UI
// until hydration is complete and we've read the persisted value (prevents
// a visible flash of the wrong market).
export function useMarketFilter(
  defaultValue: MarketFilterValue = "fr",
): {
  value: MarketFilterValue;
  setValue: (v: MarketFilterValue) => void;
  ready: boolean;
} {
  const [value, setValueState] = useState<MarketFilterValue>(defaultValue);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (isValid(raw)) setValueState(raw);
    } catch {
      // swallow — storage disabled
    }
    setReady(true);

    // Cross-instance sync: listen for broadcasts from other hook users on
    // this tab (banner <-> page toggle, etc.).
    function onSync(e: Event) {
      const detail = (e as CustomEvent<MarketFilterValue>).detail;
      if (isValid(detail)) setValueState(detail);
    }
    window.addEventListener(SYNC_EVENT, onSync as EventListener);
    return () =>
      window.removeEventListener(SYNC_EVENT, onSync as EventListener);
  }, []);

  const setValue = useCallback((v: MarketFilterValue) => {
    setValueState(v);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(STORAGE_KEY, v);
        window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: v }));
      }
    } catch {
      // ignore
    }
  }, []);

  return { value, setValue, ready };
}

// Emoji-prefixed flag glyphs by market. 'all' and 'row' use neutral globes
// since there is no country flag for them. Exported for reuse in other
// surfaces (banner, badge) so the icon choice stays consistent.
export const MARKET_FLAG: Record<MarketFilterValue, string> = {
  all: "\u{1F310}", // globe with meridians
  fr: "\u{1F1EB}\u{1F1F7}", // regional indicators FR
  us: "\u{1F1FA}\u{1F1F8}", // regional indicators US
  row: "\u{1F30D}", // earth globe europe-africa
};

// Short label for 'row' — 'Rest of World' is too wide for the toggle chip.
const OPTIONS: Array<{ key: MarketFilterValue; label: string }> = [
  { key: "all", label: "All" },
  { key: "fr", label: MARKET_LABELS.fr },
  { key: "us", label: "U.S." },
  { key: "row", label: "Rest" },
];

export default function MarketFilter({
  value,
  onChange,
  className,
}: {
  value: MarketFilterValue;
  onChange: (v: MarketFilterValue) => void;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center rounded-md border border-gray-200 bg-white p-0.5 text-xs ${
        className ?? ""
      }`}
      role="tablist"
      aria-label="Market filter"
    >
      {OPTIONS.map((opt) => {
        const active = opt.key === value;
        return (
          <button
            key={opt.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.key)}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
              active
                ? "bg-gray-900 text-white"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <span aria-hidden="true">{MARKET_FLAG[opt.key]}</span>
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// Colour families for every market-coded surface (banner, badge, etc.).
// Kept here so we never drift between banner & badge hues.
export const MARKET_SURFACE: Record<
  TargetMarket,
  { bg: string; border: string; text: string; badge: string }
> = {
  fr: {
    bg: "bg-blue-50",
    border: "border-blue-200",
    text: "text-blue-900",
    badge: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  us: {
    bg: "bg-red-50",
    border: "border-red-200",
    text: "text-red-900",
    badge: "bg-red-100 text-red-800 border border-red-200",
  },
  row: {
    bg: "bg-gray-50",
    border: "border-gray-200",
    text: "text-gray-800",
    badge: "bg-gray-100 text-gray-700 border border-gray-200",
  },
};

// Neutral look for the 'all' case — explicit white + border so the bar still
// reads as a distinct surface but without committing to a colour.
export const ALL_SURFACE = {
  bg: "bg-white",
  border: "border-gray-200",
  text: "text-gray-800",
  badge: "bg-gray-100 text-gray-700",
};

export function MarketBadge({ market }: { market: TargetMarket }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${MARKET_SURFACE[market].badge}`}
    >
      <span aria-hidden="true" className="text-[11px] leading-none">
        {MARKET_FLAG[market]}
      </span>
      <span>{market}</span>
    </span>
  );
}

// Tiny text badge for lead language — distinct from market colour so they
// don't visually collide in the Outreach panel header.
const LANGUAGE_BADGE_CLASS: Record<string, string> = {
  fr: "bg-indigo-50 text-indigo-700 border border-indigo-200",
  en: "bg-amber-50 text-amber-700 border border-amber-200",
  es: "bg-emerald-50 text-emerald-700 border border-emerald-200",
};

export function LanguageBadge({ language }: { language: string }) {
  const cls = LANGUAGE_BADGE_CLASS[language] ?? "bg-gray-50 text-gray-700 border border-gray-200";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${cls}`}
      title={`Lead speaks ${language.toUpperCase()}`}
    >
      {language}
    </span>
  );
}
