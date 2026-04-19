"use client";

import { useEffect, useState } from "react";
import { useMarketFilter } from "./MarketFilter";
import FunnelTunnel from "./FunnelTunnel";
import FunnelBreakdown from "./FunnelBreakdown";
import FunnelFilters from "./FunnelFilters";
import { getFunnelData, type FunnelDataBundle } from "@/app/actions";
import { EMPTY_FUNNEL, type FunnelPeriod } from "@/lib/funnel";
import type { FunnelMarket } from "@/lib/db";

// Client-side orchestrator:
//   - reads active market from the shared useMarketFilter hook (localStorage)
//   - keeps the period in local state (default 30d)
//   - calls the getFunnelData server action whenever either changes
const STORAGE_KEY_PERIOD = "repackit_funnel_period";

function defaultPeriod(): FunnelPeriod {
  if (typeof window === "undefined") return "30d";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_PERIOD);
    if (raw === "7d" || raw === "30d" || raw === "90d" || raw === "all") {
      return raw;
    }
  } catch {
    // ignore
  }
  return "30d";
}

export default function FunnelClient() {
  const { value: market, ready } = useMarketFilter("fr");
  const [period, setPeriodState] = useState<FunnelPeriod>("30d");
  const [data, setData] = useState<FunnelDataBundle | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // One-shot: hydrate period from localStorage after mount.
  useEffect(() => {
    setPeriodState(defaultPeriod());
  }, []);

  const setPeriod = (p: FunnelPeriod) => {
    setPeriodState(p);
    try {
      window.localStorage.setItem(STORAGE_KEY_PERIOD, p);
    } catch {
      // ignore
    }
  };

  // Fetch whenever market or period changes (and once market filter has
  // finished hydrating from localStorage to avoid a wasted "all" fetch).
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoading(true);
    const funnelMarket = market as FunnelMarket;
    getFunnelData(funnelMarket, period)
      .then((bundle) => {
        if (cancelled) return;
        setData(bundle);
        setLoading(false);
      })
      .catch((err) => {
        console.error("getFunnelData failed", err);
        if (cancelled) return;
        setData(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [market, period, ready]);

  const overview = data?.overview ?? EMPTY_FUNNEL;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-gray-600">
          Scope:{" "}
          <span className="font-semibold text-gray-900">
            {data?.scopeLabel ?? "…"}
          </span>
          <span className="ml-2 text-xs text-gray-500">
            (ICP1 actifs, hors dead/inactive)
          </span>
        </div>
        <FunnelFilters value={period} onChange={setPeriod} />
      </div>

      <FunnelTunnel counts={overview} />

      <FunnelBreakdown
        title="By niche"
        groupLabel="Niche"
        rows={data?.byNiche ?? []}
        emptyMessage={
          loading
            ? "Loading…"
            : "No leads in scope yet. Adjust market / period or log outreach events."
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FunnelBreakdown
          title="By template"
          groupLabel="Template"
          rows={data?.byTemplate ?? []}
          emptyMessage={
            loading
              ? "Loading…"
              : "No template-attributed messages yet. Pick a template in the Outreach panel before clicking \"Mark as sent\"."
          }
        />
        <FunnelBreakdown
          title="By channel (send events)"
          groupLabel="Channel"
          rows={data?.byChannel ?? []}
          emptyMessage={
            loading
              ? "Loading…"
              : "No outreach events logged yet. Breakdown populates after first \"Mark as sent\"."
          }
        />
      </div>

      {/* Documentation box — MVP caveats made explicit. */}
      <section className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <p className="font-semibold">MVP notes</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>
            1 lead = 1 unit per stage (COUNT DISTINCT lead_id). Multi-touch
            leads don&apos;t double-count.
          </li>
          <li>
            Dead / inactive leads count in <strong>Sent</strong> (if they
            were contacted before expiring) but are dropped from
            Replied / Positive / Call / Converted so the funnel stays honest.
          </li>
          <li>
            &quot;Positive&quot; is a PROXY for now — we count
            outreach_status IN (responded, call_booked, converted). Rejected
            + not_now are replied-but-not-positive.
          </li>
          <li>
            Period filter applies on leads.updated_at (MVP proxy). Per-stage
            timestamps will land when we wire outreach_events more tightly.
          </li>
        </ul>
      </section>
    </div>
  );
}
