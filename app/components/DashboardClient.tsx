"use client";

import Link from "next/link";
import type { IcpStats } from "@/lib/db";
import type { TargetMarket } from "@/lib/markets";
import IcpCard, { UnclassifiedCard } from "./IcpCard";
import MarketFilter, { useMarketFilter } from "./MarketFilter";

// Kept local — the server passes plain JSON; we don't import the full Lead type.
interface OutreachCounts {
  contactedToday: number;
  responsesPending: number;
  followUpsDue: number;
}

export interface DashboardBundle {
  icp1: IcpStats;
  icp2: IcpStats;
  icp3: IcpStats;
  unclassified: IcpStats;
  outreachCounts: OutreachCounts;
}

export interface DashboardData {
  overall: DashboardBundle;
  fr: DashboardBundle;
  us: DashboardBundle;
  // 'row' is intentionally omitted from the toggle per the product spec
  // (the CRM focuses on FR vs US) — we still compute it server-side for
  // parity with the audit script.
  row: DashboardBundle;
}

function fmt(n: number): string {
  return n.toLocaleString();
}

function OutreachLine({
  label,
  fr,
  us,
  total,
  market,
}: {
  label: string;
  fr: number;
  us: number;
  total: number;
  market: "all" | TargetMarket;
}) {
  if (market === "all") {
    return (
      <div>
        <span className="text-gray-500">{label.padEnd(20)}</span>
        <span className="font-medium">{fmt(fr)} FR</span>
        <span className="text-gray-400"> · </span>
        <span className="font-medium">{fmt(us)} US</span>
        <span className="text-gray-400"> ({fmt(total)} total)</span>
      </div>
    );
  }
  return (
    <div>
      <span className="text-gray-500">{label.padEnd(20)}</span>
      <span className="font-medium">{fmt(total)}</span>
    </div>
  );
}

export default function DashboardClient({ data }: { data: DashboardData }) {
  const { value: market, setValue: setMarket, ready } = useMarketFilter("fr");

  // Picks the bundle for the active filter. We skip 'row' from the toggle
  // so "all" remains the catch-all entry point.
  const bundle =
    market === "all"
      ? data.overall
      : market === "fr"
        ? data.fr
        : market === "us"
          ? data.us
          : data.row;

  // Placeholder avoids a flash of "all" totals while reading localStorage.
  if (!ready) {
    return (
      <div className="flex items-center gap-3">
        <div className="h-6 w-48 animate-pulse rounded bg-gray-100" />
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase tracking-wide text-gray-500">
          Market:
        </p>
        <MarketFilter value={market} onChange={setMarket} />
      </div>

      {/* ICP cards */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <IcpCard icp="icp1" stats={bundle.icp1} />
        <IcpCard icp="icp2" stats={bundle.icp2} />
        <IcpCard icp="icp3" stats={bundle.icp3} />
      </div>

      <UnclassifiedCard stats={bundle.unclassified} />

      {/* Outreach overview — segmented when market = all */}
      <section className="rounded-lg border border-gray-200 bg-white p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">
            Outreach Overview
          </h2>
          <Link
            href="/outreach"
            className="text-sm font-medium text-gray-700 hover:text-gray-900"
          >
            Go to Outreach →
          </Link>
        </div>
        <div className="space-y-1 font-mono text-sm text-gray-700">
          <OutreachLine
            label="Today contacted"
            fr={data.fr.outreachCounts.contactedToday}
            us={data.us.outreachCounts.contactedToday}
            total={bundle.outreachCounts.contactedToday}
            market={market}
          />
          <OutreachLine
            label="Responses pending"
            fr={data.fr.outreachCounts.responsesPending}
            us={data.us.outreachCounts.responsesPending}
            total={bundle.outreachCounts.responsesPending}
            market={market}
          />
          <OutreachLine
            label="Follow-ups due"
            fr={data.fr.outreachCounts.followUpsDue}
            us={data.us.outreachCounts.followUpsDue}
            total={bundle.outreachCounts.followUpsDue}
            market={market}
          />
        </div>
      </section>
    </>
  );
}
