"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Lead, OutreachStats, OutreachStatus } from "@/lib/db";
import OutreachPanel from "@/app/components/OutreachPanel";
import {
  OUTREACH_STATUS_BADGE,
  OUTREACH_STATUS_LABEL,
} from "@/lib/outreachStatus";
import { ICP_BADGE, ICP_LABELS, type Icp } from "@/lib/icp";
import MarketFilter, { useMarketFilter } from "@/app/components/MarketFilter";
import PageTitle from "@/app/components/PageTitle";
import type { OutreachDashboardMulti } from "@/app/actions";

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function daysSince(iso: string): number {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const ms = Date.now() - d.getTime();
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
}

const PIPELINE_COLUMNS: OutreachStatus[] = [
  "qualified",
  "dm_sent",
  "email_sent",
  "responded",
  "call_booked",
  "converted",
  "rejected",
];

function pct(num: number): string {
  return `${Math.round(num * 100)}%`;
}

export default function OutreachClient({
  data,
}: {
  data: OutreachDashboardMulti;
}) {
  const { value: market, setValue: setMarket } = useMarketFilter("fr");

  // Pick the bundle for the active filter.
  const bundle = useMemo(() => {
    if (market === "all") return data.all;
    if (market === "fr") return data.fr;
    if (market === "us") return data.us;
    return data.row;
  }, [data, market]);

  const [panelLead, setPanelLead] = useState<Lead | null>(null);
  const [pipelineFilter, setPipelineFilter] = useState<OutreachStatus | null>(
    null,
  );

  // Local copies for optimistic updates — reset whenever the bundle changes
  // (market toggle or server refresh).
  const [toContact, setToContact] = useState<Lead[]>(bundle.toContact);
  const [followUpsDue, setFollowUpsDue] = useState<Lead[]>(bundle.followUpsDue);
  useEffect(() => {
    setToContact(bundle.toContact);
    setFollowUpsDue(bundle.followUpsDue);
  }, [bundle.toContact, bundle.followUpsDue]);

  const { pipelineStats, metrics } = bundle;
  const visibleToContact = toContact.slice(0, 20);

  function handleLeadPatch(id: number, patch: Partial<Lead>) {
    const apply = (list: Lead[]) =>
      list.map((l) => (l.id === id ? { ...l, ...patch } : l));
    setToContact(apply);
    setFollowUpsDue(apply);
    // Keep the panelLead object in sync too so the header reflects new status.
    setPanelLead((cur) => (cur && cur.id === id ? { ...cur, ...patch } : cur));
  }

  const topRejection = Object.entries(metrics.by_rejection_reason).sort(
    (a, b) => b[1] - a[1],
  )[0];

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-start justify-between">
        <PageTitle
          base="Outreach"
          subtitle="Contact creators, track responses, manage follow-ups"
        />
        <MarketFilter value={market} onChange={setMarket} />
      </div>

      {/* SECTION 1 — Today */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* To Contact */}
        <section className="rounded-lg border border-gray-200 bg-gray-50 p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900">To Contact</h2>
            <Link
              href="/leads?outreach_status=to_contact"
              className="text-sm text-gray-600 hover:underline"
            >
              Show all →
            </Link>
          </div>
          {visibleToContact.length === 0 ? (
            <p className="text-sm text-gray-500">
              No leads in the queue. Mark some leads as Qualified from the Leads
              page.
            </p>
          ) : (
            <ul className="divide-y divide-gray-200">
              {visibleToContact.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <a
                      href={l.channel_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-sm font-medium text-gray-900 hover:underline"
                    >
                      {l.channel_name}
                    </a>
                    <div className="flex items-center gap-1.5 text-xs text-gray-500">
                      <span>{formatSubs(l.subscribers)}</span>
                      {l.icp && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-medium ${ICP_BADGE[l.icp as Icp]}`}
                        >
                          {ICP_LABELS[l.icp as Icp]}
                        </span>
                      )}
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">
                        {l.niche}
                      </span>
                      <span className="flex gap-0.5">
                        {l.email && <span title={l.email}>📧</span>}
                        {l.instagram_handle && (
                          <span title={l.instagram_handle}>📸</span>
                        )}
                        {l.linkedin_url && <span title="LinkedIn">💼</span>}
                      </span>
                      {l.priority === "high" && (
                        <span className="rounded bg-red-100 px-1 text-red-700">
                          HIGH
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => setPanelLead(l)}
                    className="rounded-md bg-gray-900 px-3 py-1.5 text-xs text-white hover:bg-gray-800"
                  >
                    Contact →
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Follow-ups due */}
        <section className="rounded-lg border border-gray-200 bg-gray-50 p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold text-gray-900">
            Follow-ups due
          </h2>
          {followUpsDue.length === 0 ? (
            <p className="text-sm text-gray-500">No follow-ups due today.</p>
          ) : (
            <ul className="divide-y divide-gray-200">
              {followUpsDue.map((l) => {
                const days = l.next_follow_up
                  ? daysSince(l.next_follow_up)
                  : 0;
                return (
                  <li
                    key={l.id}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-gray-900">
                        {l.channel_name}
                      </div>
                      <div className="text-xs text-gray-500">
                        {days === 0 ? "Due today" : `Due ${days}d ago`}
                      </div>
                    </div>
                    <button
                      onClick={() => setPanelLead(l)}
                      className="rounded-md bg-orange-600 px-3 py-1.5 text-xs text-white hover:bg-orange-700"
                    >
                      Follow up →
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* SECTION 2 — Pipeline */}
      <section>
        <h2 className="mb-3 text-lg font-semibold text-gray-900">Pipeline</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
          {PIPELINE_COLUMNS.map((status) => {
            const count = pipelineStats[status] ?? 0;
            const isActive = pipelineFilter === status;
            return (
              <button
                key={status}
                onClick={() =>
                  setPipelineFilter(isActive ? null : status)
                }
                className={`rounded-lg border px-3 py-3 text-left transition ${
                  isActive ? "ring-2 ring-gray-900" : ""
                } ${OUTREACH_STATUS_BADGE[status]}`}
              >
                <div className="text-xs font-medium uppercase tracking-wide">
                  {OUTREACH_STATUS_LABEL[status]}
                </div>
                <div className="mt-1 text-2xl font-bold">{count}</div>
              </button>
            );
          })}
        </div>
        {pipelineFilter && (
          <div className="mt-4">
            <Link
              href={`/leads?outreach_status=${pipelineFilter}`}
              className="text-sm text-gray-700 hover:underline"
            >
              View {OUTREACH_STATUS_LABEL[pipelineFilter]} leads →
            </Link>
          </div>
        )}
      </section>

      {/* SECTION 3 — Metrics */}
      <section>
        <h2 className="mb-3 text-lg font-semibold text-gray-900">Metrics</h2>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Metric label="Total contacted" value={metrics.total_contacted} />
          <Metric
            label="Response rate"
            value={pct(metrics.response_rate)}
            sub={`${metrics.total_responded} responded`}
          />
          <Metric
            label="Conversion rate"
            value={pct(metrics.conversion_rate)}
            sub={`${metrics.total_converted} converted`}
          />
          <Metric
            label="Avg. touchpoints"
            value={metrics.avg_touchpoints_before_response.toFixed(1)}
            sub="before response"
          />
        </div>

        {/* By market comparison — only meaningful when viewing the aggregate. */}
        {market === "all" && (
          <div className="mt-6 rounded-lg border border-gray-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-semibold text-gray-700">
              By Market
            </h3>
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-gray-500">
                <tr>
                  <th className="py-1 text-left">Market</th>
                  <th className="py-1 text-right">Contacted</th>
                  <th className="py-1 text-right">Responded</th>
                  <th className="py-1 text-right">Response rate</th>
                  <th className="py-1 text-right">Converted</th>
                  <th className="py-1 text-right">Conv. rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(
                  [
                    { key: "fr", label: "France", m: data.fr.metrics },
                    { key: "us", label: "United States", m: data.us.metrics },
                  ] as const
                ).map(({ key, label, m }) => (
                  <tr key={key}>
                    <td className="py-1 text-left font-medium">{label}</td>
                    <td className="py-1 text-right tabular-nums">
                      {m.total_contacted}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {m.total_responded}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {pct(m.response_rate)}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {m.total_converted}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {pct(m.conversion_rate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {topRejection && (
          <p className="mt-3 text-xs text-gray-500">
            Top rejection reason:{" "}
            <span className="font-medium text-red-600">{topRejection[0]}</span>{" "}
            ({topRejection[1]})
          </p>
        )}

        {/* By ICP */}
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-semibold text-gray-700">By ICP</h3>
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-gray-500">
                <tr>
                  <th className="py-1 text-left">ICP</th>
                  <th className="py-1 text-right">Contacted</th>
                  <th className="py-1 text-right">Responded</th>
                  <th className="py-1 text-right">Rate</th>
                  <th className="py-1 text-right">Converted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {Object.entries(metrics.by_icp).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-3 text-center text-gray-400">
                      No data yet
                    </td>
                  </tr>
                ) : (
                  Object.entries(metrics.by_icp).map(([icp, s]) => (
                    <tr key={icp}>
                      <td className="py-1 text-left font-medium uppercase">
                        {icp}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {s.contacted}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {s.responded}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {pct(s.response_rate)}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {s.converted}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-semibold text-gray-700">
              By Channel
            </h3>
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-gray-500">
                <tr>
                  <th className="py-1 text-left">Channel</th>
                  <th className="py-1 text-right">Sent</th>
                  <th className="py-1 text-right">Responded</th>
                  <th className="py-1 text-right">Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {Object.entries(metrics.by_channel).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-gray-400">
                      No data yet
                    </td>
                  </tr>
                ) : (
                  Object.entries(metrics.by_channel).map(([ch, s]) => (
                    <tr key={ch}>
                      <td className="py-1 text-left capitalize">{ch}</td>
                      <td className="py-1 text-right tabular-nums">{s.sent}</td>
                      <td className="py-1 text-right tabular-nums">
                        {s.responded}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {pct(s.rate)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {panelLead && (
        <OutreachPanel
          lead={panelLead}
          onClose={() => setPanelLead(null)}
          onLeadPatch={(patch) => handleLeadPatch(panelLead.id, patch)}
        />
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="text-xs uppercase tracking-wide text-gray-500">
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
      {sub && <div className="text-xs text-gray-500">{sub}</div>}
    </div>
  );
}
