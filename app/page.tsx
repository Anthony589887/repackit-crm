import Link from "next/link";
import {
  getDistinctNiches,
  getIcpStats,
  getRecentLeads,
  getRecentlyUpdatedLeads,
  getUnenrichedLeads,
} from "@/lib/db";
import IcpCard, { UnclassifiedCard } from "./components/IcpCard";
import ScrapeForm from "./components/ScrapeForm";
import EnrichButton from "./components/EnrichButton";
import { ICP_BADGE, ICP_LABELS, type Icp } from "@/lib/icp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function timeAgo(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const diff = Date.now() - date.getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

export default async function Dashboard() {
  const [
    icp1Stats,
    icp2Stats,
    icp3Stats,
    unclassifiedStats,
    niches,
    recent,
    recentStatusChanges,
    unenriched,
  ] = await Promise.all([
    getIcpStats("icp1"),
    getIcpStats("icp2"),
    getIcpStats("icp3"),
    getIcpStats("unclassified"),
    getDistinctNiches(),
    getRecentLeads(10),
    getRecentlyUpdatedLeads(5),
    getUnenrichedLeads(1000),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">RepackIt CRM</h1>
        <p className="text-sm text-gray-500">
          YouTube Creator Distribution Engine
        </p>
      </div>

      {/* ICP cards */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <IcpCard icp="icp1" stats={icp1Stats} />
        <IcpCard icp="icp2" stats={icp2Stats} />
        <IcpCard icp="icp3" stats={icp3Stats} />
      </div>

      <UnclassifiedCard stats={unclassifiedStats} />

      {/* Quick actions */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">Scrape</h2>
          <ScrapeForm niches={niches} />
        </section>
        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">Enrich</h2>
          <EnrichButton remaining={unenriched.length} />
        </section>
      </div>

      {/* Activity */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">
            Recent leads
          </h2>
          {recent.length === 0 ? (
            <p className="text-sm text-gray-500">No leads yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100 text-sm">
              {recent.map((l) => (
                <li key={l.id} className="flex items-center justify-between py-2">
                  <div className="flex min-w-0 flex-col">
                    <Link
                      href={`/leads?icp=${l.icp ?? "unclassified"}`}
                      className="truncate font-medium text-gray-900 hover:underline"
                    >
                      {l.channel_name}
                    </Link>
                    <span className="text-xs text-gray-500">
                      {l.niche} · {formatSubs(l.subscribers)} subs
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {l.icp ? (
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${ICP_BADGE[l.icp as Icp]}`}
                      >
                        {ICP_LABELS[l.icp as Icp]}
                      </span>
                    ) : (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-400">
                        —
                      </span>
                    )}
                    <span className="text-gray-400">{timeAgo(l.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">
            Recent status changes
          </h2>
          {recentStatusChanges.length === 0 ? (
            <p className="text-sm text-gray-500">No status activity yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100 text-sm">
              {recentStatusChanges.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between py-2"
                >
                  <span className="truncate font-medium text-gray-900">
                    {l.channel_name}
                  </span>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-700">
                      {l.status}
                    </span>
                    <span className="text-gray-400">
                      {timeAgo(l.updated_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
