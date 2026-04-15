"use client";

import { useMemo, useState, useTransition, useEffect, useCallback } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import type { Lead } from "@/lib/db";
import StatusSelect, { STATUS_OPTIONS } from "./StatusSelect";
import CopyButton from "./CopyButton";
import NotesModal from "./NotesModal";
import StatsBar from "./StatsBar";
import IcpSelect from "./IcpSelect";
import { removeLead } from "@/app/actions";

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toString();
}

function truncateEmail(email: string, max = 25): string {
  if (email.length <= max) return email;
  return email.slice(0, max - 1) + "…";
}

const NICHE_CLASS: Record<string, string> = {
  "course-creator": "bg-blue-100 text-blue-700",
  coach: "bg-indigo-100 text-indigo-700",
  fitness: "bg-green-100 text-green-700",
  "music-education": "bg-purple-100 text-purple-700",
  "digital-products": "bg-amber-100 text-amber-700",
};

function nicheBadge(niche: string): string {
  return NICHE_CLASS[niche] ?? "bg-gray-100 text-gray-700";
}

function enrichmentLevel(lead: {
  about_page_fetched: number;
  ig_bio_fetched: number;
  website_fetched: number;
  instagram_handle: string | null;
  website_url: string | null;
}): "full" | "partial" | "none" {
  const aboutOk = lead.about_page_fetched === 1;
  const igApplicable = !!lead.instagram_handle;
  const igOk = !igApplicable || lead.ig_bio_fetched === 1;
  const webApplicable = !!lead.website_url;
  const webOk = !webApplicable || lead.website_fetched === 1;
  if (aboutOk && igOk && webOk) return "full";
  if (!aboutOk && lead.ig_bio_fetched === 0 && lead.website_fetched === 0)
    return "none";
  return "partial";
}

function EnrichBadge({
  lead,
}: {
  lead: {
    about_page_fetched: number;
    ig_bio_fetched: number;
    website_fetched: number;
    instagram_handle: string | null;
    website_url: string | null;
  };
}) {
  const level = enrichmentLevel(lead);
  const color =
    level === "full"
      ? "bg-green-500"
      : level === "partial"
        ? "bg-amber-400"
        : "bg-gray-300";
  const title =
    level === "full"
      ? "Fully enriched — all applicable levels fetched"
      : level === "partial"
        ? "Partially enriched — some levels still pending"
        : "Not enriched";
  return (
    <span
      className={`ml-1 inline-block h-1.5 w-1.5 rounded-full ${color}`}
      title={title}
    />
  );
}

type SortKey = "subscribers" | "channel_name";
type SortDir = "asc" | "desc";

export default function LeadsTable({
  leads,
  niches,
}: {
  leads: Lead[];
  niches: string[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // icp is externally controlled (via URL / tabs) — not a local filter state
  const icpParam = searchParams.get("icp") ?? "";

  // Filter state — initialized from URL query params
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [niche, setNiche] = useState(searchParams.get("niche") ?? "");
  const [status, setStatus] = useState(searchParams.get("status") ?? "");
  const [hasEmail, setHasEmail] = useState(searchParams.get("hasEmail") === "true");
  const [hasInstagram, setHasInstagram] = useState(
    searchParams.get("hasInstagram") === "true",
  );
  const [enrichment, setEnrichment] = useState(
    searchParams.get("enrichment") ?? "",
  );

  const [sortKey, setSortKey] = useState<SortKey>("subscribers");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const [notesFor, setNotesFor] = useState<Lead | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [, startTransition] = useTransition();

  // Sync state → URL query params (preserves the ICP tab selection)
  useEffect(() => {
    const params = new URLSearchParams();
    if (icpParam) params.set("icp", icpParam);
    if (search) params.set("search", search);
    if (niche) params.set("niche", niche);
    if (status) params.set("status", status);
    if (hasEmail) params.set("hasEmail", "true");
    if (hasInstagram) params.set("hasInstagram", "true");
    if (enrichment) params.set("enrichment", enrichment);
    const qs = params.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    router.replace(url, { scroll: false });
  }, [search, niche, status, hasEmail, hasInstagram, enrichment, icpParam, pathname, router]);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    const out = leads.filter((l) => {
      if (niche && l.niche !== niche) return false;
      if (status && l.status !== status) return false;
      if (hasEmail && (!l.email || l.email === "")) return false;
      if (hasInstagram && (!l.instagram_handle || l.instagram_handle === ""))
        return false;
      if (enrichment) {
        const level = enrichmentLevel(l);
        if (level !== enrichment) return false;
      }
      if (s && !l.channel_name.toLowerCase().includes(s)) return false;
      return true;
    });
    const sorted = [...out].sort((a, b) => {
      if (sortKey === "subscribers") {
        return sortDir === "desc"
          ? b.subscribers - a.subscribers
          : a.subscribers - b.subscribers;
      }
      const cmp = a.channel_name.localeCompare(b.channel_name);
      return sortDir === "desc" ? -cmp : cmp;
    });
    return sorted;
  }, [leads, search, niche, status, hasEmail, hasInstagram, enrichment, sortKey, sortDir]);

  const stats = useMemo(() => {
    const withEmailCount = filtered.filter((l) => !!l.email).length;
    const withIgCount = filtered.filter((l) => !!l.instagram_handle).length;
    return { withEmailCount, withIgCount };
  }, [filtered]);

  const filtersActive =
    !!search || !!niche || !!status || hasEmail || hasInstagram || !!enrichment;

  const clearFilters = useCallback(() => {
    setSearch("");
    setNiche("");
    setStatus("");
    setHasEmail(false);
    setHasInstagram(false);
    setEnrichment("");
  }, []);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function sortIndicator(key: SortKey): string {
    if (sortKey !== key) return "";
    return sortDir === "desc" ? " ▼" : " ▲";
  }

  function onDelete(lead: Lead) {
    if (!window.confirm(`Delete ${lead.channel_name}?`)) return;
    setDeleting(lead.id);
    startTransition(async () => {
      await removeLead(lead.id);
      router.refresh();
      setDeleting(null);
    });
  }

  return (
    <div className="flex flex-col gap-4 pb-20">
      {/* Stats */}
      <div>
        <StatsBar
          visible={filtered.length}
          total={leads.length}
          withEmail={stats.withEmailCount}
          withInstagram={stats.withIgCount}
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-gray-200 bg-white p-3">
        <div className="relative">
          <svg
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="text"
            placeholder="Search channels..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-64 rounded-md border border-gray-300 py-1.5 pl-8 pr-3 text-sm outline-none focus:border-gray-500"
          />
        </div>

        <select
          value={niche}
          onChange={(e) => setNiche(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
        >
          <option value="">All niches</option>
          {niches.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-1.5 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={hasEmail}
            onChange={(e) => setHasEmail(e.target.checked)}
            className="h-4 w-4 rounded border-gray-300"
          />
          Has email
        </label>

        <label className="flex items-center gap-1.5 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={hasInstagram}
            onChange={(e) => setHasInstagram(e.target.checked)}
            className="h-4 w-4 rounded border-gray-300"
          />
          Has Instagram
        </label>

        <select
          value={enrichment}
          onChange={(e) => setEnrichment(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
          title="Enrichment status"
        >
          <option value="">Enrichment: All</option>
          <option value="full">Fully enriched</option>
          <option value="partial">Partially enriched</option>
          <option value="none">Not enriched</option>
        </select>

        {filtersActive && (
          <button
            type="button"
            onClick={clearFilters}
            className="ml-auto rounded-md px-2 py-1 text-sm text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          >
            Clear
          </button>
        )}
      </div>

      {/* Table or empty state */}
      {leads.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th
                  className="cursor-pointer px-4 py-2 font-medium hover:text-gray-900"
                  onClick={() => toggleSort("channel_name")}
                >
                  Channel{sortIndicator("channel_name")}
                </th>
                <th
                  className="cursor-pointer px-4 py-2 font-medium hover:text-gray-900"
                  onClick={() => toggleSort("subscribers")}
                >
                  Subs{sortIndicator("subscribers")}
                </th>
                <th className="px-4 py-2 font-medium">Niche</th>
                <th className="px-4 py-2 font-medium">ICP</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Instagram</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => (
                <tr
                  key={lead.id}
                  className={`border-b border-gray-100 last:border-b-0 hover:bg-gray-50 ${
                    deleting === lead.id ? "opacity-50" : ""
                  }`}
                >
                  <td className="px-4 py-2.5 align-top">
                    <a
                      href={lead.channel_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-blue-600 hover:underline"
                    >
                      {lead.channel_name}
                    </a>
                    <div className="flex items-center gap-2 text-xs text-gray-500">
                      {lead.custom_url && <span>{lead.custom_url}</span>}
                      {lead.country && (
                        <span className="text-gray-400">{lead.country}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 align-top tabular-nums text-gray-800">
                    {formatSubs(lead.subscribers)}
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${nicheBadge(lead.niche)}`}
                    >
                      {lead.niche}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <IcpSelect id={lead.id} initialIcp={lead.icp} />
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    {lead.email ? (
                      <div className="flex items-center gap-1">
                        <span
                          className="font-mono text-xs text-gray-800"
                          title={lead.email}
                        >
                          {truncateEmail(lead.email)}
                        </span>
                        <CopyButton value={lead.email} />
                        <EnrichBadge lead={lead} />
                      </div>
                    ) : (
                      <span className="inline-flex items-center">
                        <span className="text-gray-300">—</span>
                        <EnrichBadge lead={lead} />
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    {lead.instagram_handle ? (
                      <a
                        href={
                          lead.instagram_url ??
                          `https://instagram.com/${lead.instagram_handle}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-pink-600 hover:underline"
                      >
                        @{lead.instagram_handle}
                      </a>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <StatusSelect id={lead.id} initialStatus={lead.status} />
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setNotesFor(lead)}
                        className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                        title="Edit notes"
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(lead)}
                        className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600"
                        title="Delete lead"
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6" />
                          <path d="M10 11v6" />
                          <path d="M14 11v6" />
                          <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">
                    No leads match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Bottom bar */}
      {leads.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 border-t border-gray-200 bg-gray-50/90 px-6 py-2 text-sm text-gray-600 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between">
            <span>
              Showing {filtered.length} of {leads.length} leads
            </span>
            {filtersActive && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-gray-700 hover:text-gray-900 hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      )}

      {notesFor && (
        <NotesModal
          id={notesFor.id}
          channelName={notesFor.channel_name}
          initialNotes={notesFor.notes}
          onClose={() => setNotesFor(null)}
        />
      )}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
      <svg
        width="40"
        height="40"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-gray-400"
      >
        <path d="M5 12.55a11 11 0 0 1 14.08 0" />
        <path d="M1.42 9a16 16 0 0 1 21.16 0" />
        <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
        <line x1="12" y1="20" x2="12.01" y2="20" />
      </svg>
      <h2 className="text-lg font-semibold text-gray-900">No leads yet</h2>
      <p className="text-sm text-gray-500">Run the scraper to import creators:</p>
      <pre className="mt-2 whitespace-pre rounded-md bg-gray-900 px-4 py-3 text-left text-xs text-gray-100">
{`npm run scrape -- search "your keyword" --niche your-niche
npm run scrape -- enrich`}
      </pre>
    </div>
  );
}
