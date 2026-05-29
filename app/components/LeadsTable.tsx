"use client";

import { useMemo, useState, useTransition, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Lead, OutreachStatus } from "@/lib/db";
import CopyButton from "./CopyButton";
import NotesModal from "./NotesModal";
import StatsBar from "./StatsBar";
import IcpSelect from "./IcpSelect";
import IcpTabs from "./IcpTabs";
import OutreachPanel from "./OutreachPanel";
import { bulkUpdateOutreachStatus, removeLead } from "@/app/actions";
import {
  OUTREACH_STATUS_BADGE,
  OUTREACH_STATUS_LABEL,
  OUTREACH_STATUS_OPTIONS,
} from "@/lib/outreachStatus";
import MarketFilter, { MarketBadge, useMarketFilter } from "./MarketFilter";
import {
  formatLastVideoLabel,
  getActivityStatus,
  type ActivityStatus,
} from "@/lib/activity";

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toString();
}

function truncateEmail(email: string, max = 25): string {
  if (email.length <= max) return email;
  return email.slice(0, max - 1) + "…";
}

function daysSince(iso: string): number {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const ms = Date.now() - d.getTime();
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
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

// Tailwind classes keyed by ActivityStatus. Kept here rather than in
// lib/activity.ts because activity.ts has no UI / Tailwind deps.
const ACTIVITY_BADGE_CLASS: Record<ActivityStatus, string> = {
  active: "bg-green-50 text-green-900 border border-green-200",
  semi_active: "bg-orange-50 text-orange-900 border border-orange-200",
  inactive: "bg-red-50 text-red-900 border border-red-200",
  unknown: "bg-gray-50 text-gray-500 border border-gray-200",
};

function LastVideoBadge({
  lastVideoPublishedAt,
}: {
  lastVideoPublishedAt: string | null;
}) {
  const status = getActivityStatus(lastVideoPublishedAt);
  const label = formatLastVideoLabel(lastVideoPublishedAt);
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${ACTIVITY_BADGE_CLASS[status]}`}
      title={
        lastVideoPublishedAt
          ? `Last video: ${lastVideoPublishedAt.slice(0, 10)} (${status})`
          : "No last-video data — run backfill:activity"
      }
    >
      {label}
    </span>
  );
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

function VerifyBadge({ verified }: { verified: string | null }) {
  if (!verified) return null;
  if (verified === "valid") {
    return (
      <span
        className="ml-0.5 inline-block h-3.5 w-3.5 rounded-full bg-green-500 text-[9px] font-bold leading-[14px] text-white"
        title="Email verified as valid"
      >
        ✓
      </span>
    );
  }
  if (verified === "catch-all") {
    return (
      <span
        className="ml-0.5 inline-block h-3.5 w-3.5 rounded-full bg-orange-400 text-[9px] font-bold leading-[14px] text-white"
        title="Email catch-all (domain accepts everything)"
      >
        ⚠
      </span>
    );
  }
  if (verified === "unknown") {
    return (
      <span
        className="ml-0.5 inline-block h-3.5 w-3.5 rounded-full bg-gray-400 text-[9px] font-bold leading-[14px] text-white"
        title="Email verification status unknown"
      >
        ?
      </span>
    );
  }
  return null;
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
      ? "Fully enriched"
      : level === "partial"
        ? "Partially enriched"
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
  leads: initialLeads,
  niches,
}: {
  leads: Lead[];
  niches: string[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Initial values read once from URL — after mount, all filtering is pure client state.
  const initialIcp = searchParams.get("icp") ?? "";
  const initialSearch = searchParams.get("search") ?? "";
  const initialNiche = searchParams.get("niche") ?? "";
  const initialOutreach = searchParams.get("outreach_status") ?? "";
  const initialHasEmail = searchParams.get("hasEmail") === "true";
  const initialHasIg = searchParams.get("hasInstagram") === "true";
  const initialEnrichment = searchParams.get("enrichment") ?? "";

  // Local leads state — all mutations update this optimistically.
  const [leads, setLeads] = useState<Lead[]>(initialLeads);
  // Re-sync when the server sends a fresh list (e.g. after router.refresh on delete/bulk).
  useEffect(() => {
    setLeads(initialLeads);
  }, [initialLeads]);

  const patchLead = useCallback(
    (id: number, patch: Partial<Lead>) => {
      setLeads((prev) =>
        prev.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      );
    },
    [],
  );

  const [activeIcp, setActiveIcp] = useState<string>(initialIcp);
  const [search, setSearch] = useState(initialSearch);
  const [niche, setNiche] = useState(initialNiche);
  const [outreachStatus, setOutreachStatus] = useState(initialOutreach);
  const [hasEmail, setHasEmail] = useState(initialHasEmail);
  const [hasInstagram, setHasInstagram] = useState(initialHasIg);
  const [enrichment, setEnrichment] = useState(initialEnrichment);

  const [sortKey, setSortKey] = useState<SortKey>("subscribers");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const { value: market, setValue: setMarket } = useMarketFilter("fr");
  // Hide-inactive filter — persisted in localStorage (default: true).
  // Applied BOTH on activity_status='inactive' (derived from last_video)
  // AND on outreach_status='inactive' (set by the bulk soft-delete step).
  const [hideInactive, setHideInactive] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("repackit_hide_inactive");
      if (raw === "false") setHideInactive(false);
      else if (raw === "true") setHideInactive(true);
    } catch {
      // storage disabled
    }
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        "repackit_hide_inactive",
        hideInactive ? "true" : "false",
      );
    } catch {
      // storage disabled
    }
  }, [hideInactive]);

  const [notesFor, setNotesFor] = useState<Lead | null>(null);
  const [panelLead, setPanelLead] = useState<Lead | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [, startTransition] = useTransition();

  // Sync filter state to URL via history API only — does NOT trigger a server
  // refetch (unlike router.replace). Purely for bookmarking / refresh-to-same-state.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (activeIcp) params.set("icp", activeIcp);
    if (search) params.set("search", search);
    if (niche) params.set("niche", niche);
    if (outreachStatus) params.set("outreach_status", outreachStatus);
    if (hasEmail) params.set("hasEmail", "true");
    if (hasInstagram) params.set("hasInstagram", "true");
    if (enrichment) params.set("enrichment", enrichment);
    const qs = params.toString();
    const url = qs
      ? `${window.location.pathname}?${qs}`
      : window.location.pathname;
    window.history.replaceState(null, "", url);
  }, [activeIcp, search, niche, outreachStatus, hasEmail, hasInstagram, enrichment]);

  const icpCounts = useMemo(() => {
    const counts: Record<string, number> = {
      "": leads.length,
      icp1: 0,
      icp2: 0,
      icp3: 0,
      unclassified: 0,
    };
    for (const l of leads) {
      if (l.icp === "icp1") counts.icp1++;
      else if (l.icp === "icp2") counts.icp2++;
      else if (l.icp === "icp3") counts.icp3++;
      else counts.unclassified++;
    }
    return counts;
  }, [leads]);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    const out = leads.filter((l) => {
      if (activeIcp === "unclassified") {
        if (l.icp !== null) return false;
      } else if (activeIcp) {
        if (l.icp !== activeIcp) return false;
      }
      if (market !== "all" && l.target_market !== market) return false;
      if (niche && l.niche !== niche) return false;
      if (outreachStatus && l.outreach_status !== outreachStatus) return false;
      if (hasEmail && (!l.email || l.email === "")) return false;
      if (hasInstagram && (!l.instagram_handle || l.instagram_handle === ""))
        return false;
      if (enrichment) {
        const level = enrichmentLevel(l);
        if (level !== enrichment) return false;
      }
      if (hideInactive) {
        // Drop if either signal says inactive: activity status derived from
        // last video OR manual soft-delete via outreach_status.
        if (getActivityStatus(l.last_video_published_at) === "inactive") {
          return false;
        }
        if (l.outreach_status === "inactive") return false;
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
  }, [leads, activeIcp, market, search, niche, outreachStatus, hasEmail, hasInstagram, enrichment, hideInactive, sortKey, sortDir]);

  // Count how many leads the current market/ICP/niche/... filters would
  // match if `hideInactive` were OFF — the difference with `filtered.length`
  // gives us the "Y inactive hidden" number we surface under the filter bar.
  const inactiveHiddenCount = useMemo(() => {
    if (!hideInactive) return 0;
    let n = 0;
    const s = search.trim().toLowerCase();
    for (const l of leads) {
      if (activeIcp === "unclassified") {
        if (l.icp !== null) continue;
      } else if (activeIcp) {
        if (l.icp !== activeIcp) continue;
      }
      if (market !== "all" && l.target_market !== market) continue;
      if (niche && l.niche !== niche) continue;
      if (outreachStatus && l.outreach_status !== outreachStatus) continue;
      if (hasEmail && (!l.email || l.email === "")) continue;
      if (
        hasInstagram &&
        (!l.instagram_handle || l.instagram_handle === "")
      )
        continue;
      if (enrichment) {
        const level = enrichmentLevel(l);
        if (level !== enrichment) continue;
      }
      if (s && !l.channel_name.toLowerCase().includes(s)) continue;
      if (
        getActivityStatus(l.last_video_published_at) === "inactive" ||
        l.outreach_status === "inactive"
      ) {
        n++;
      }
    }
    return n;
  }, [leads, activeIcp, market, search, niche, outreachStatus, hasEmail, hasInstagram, enrichment, hideInactive]);

  const stats = useMemo(() => {
    const withEmailCount = filtered.filter((l) => !!l.email).length;
    const withIgCount = filtered.filter((l) => !!l.instagram_handle).length;
    return { withEmailCount, withIgCount };
  }, [filtered]);

  const filtersActive =
    !!search || !!niche || !!outreachStatus || hasEmail || hasInstagram || !!enrichment;

  const clearFilters = useCallback(() => {
    setSearch("");
    setNiche("");
    setOutreachStatus("");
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
    // Optimistic: remove from local list immediately
    setLeads((prev) => prev.filter((l) => l.id !== lead.id));
    startTransition(async () => {
      try {
        await removeLead(lead.id);
      } catch {
        // On error, resync from server
        router.refresh();
      } finally {
        setDeleting(null);
      }
    });
  }

  function toggleSelect(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    setSelected(new Set(filtered.map((l) => l.id)));
  }
  function deselectAll() {
    setSelected(new Set());
  }

  function runBulk(status: OutreachStatus) {
    if (selected.size === 0) return;
    const ids = Array.from(selected);
    // Optimistic: patch all selected leads locally
    setLeads((prev) =>
      prev.map((l) =>
        selected.has(l.id) ? { ...l, outreach_status: status } : l,
      ),
    );
    setSelected(new Set());
    startTransition(async () => {
      try {
        await bulkUpdateOutreachStatus(ids, status);
      } catch {
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4 pb-20">
      <IcpTabs
        active={activeIcp}
        counts={icpCounts}
        onChange={setActiveIcp}
      />
      <div>
        <StatsBar
          visible={filtered.length}
          total={leads.length}
          withEmail={stats.withEmailCount}
          withInstagram={stats.withIgCount}
        />
        {hideInactive && inactiveHiddenCount > 0 && (
          <p className="mt-1 text-xs text-gray-500">
            Showing {filtered.length} active lead
            {filtered.length === 1 ? "" : "s"} ·{" "}
            <span className="text-red-700">
              {inactiveHiddenCount} inactive hidden
            </span>
          </p>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border border-gray-900 bg-gray-900 px-4 py-2 text-sm text-white shadow">
          <span className="font-medium">{selected.size} leads selected</span>
          <div className="ml-auto flex flex-wrap gap-2">
            <button
              onClick={() => runBulk("qualified")}
              className="rounded-md bg-purple-600 px-2.5 py-1 text-xs hover:bg-purple-700"
            >
              Mark as qualified
            </button>
            <button
              onClick={() => runBulk("to_contact")}
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs hover:bg-indigo-700"
            >
              Mark as to_contact
            </button>
            <button
              onClick={() => runBulk("dead")}
              className="rounded-md bg-red-600 px-2.5 py-1 text-xs hover:bg-red-700"
            >
              Mark as dead
            </button>
            <button
              onClick={selectAllVisible}
              className="rounded-md border border-gray-600 px-2.5 py-1 text-xs hover:bg-gray-800"
            >
              Select all visible
            </button>
            <button
              onClick={deselectAll}
              className="rounded-md border border-gray-600 px-2.5 py-1 text-xs hover:bg-gray-800"
            >
              Deselect all
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-gray-200 bg-white p-3">
        <MarketFilter value={market} onChange={setMarket} />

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
          value={outreachStatus}
          onChange={(e) => setOutreachStatus(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
        >
          <option value="">All outreach</option>
          {OUTREACH_STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {OUTREACH_STATUS_LABEL[s]}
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

        <label
          className="flex items-center gap-1.5 text-sm text-gray-700"
          title="Exclude leads whose last video is >= 90 days old, or tagged inactive"
        >
          <input
            type="checkbox"
            checked={hideInactive}
            onChange={(e) => setHideInactive(e.target.checked)}
            className="h-4 w-4 rounded border-gray-300"
          />
          Hide inactive
        </label>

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

      {leads.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300"
                    checked={
                      filtered.length > 0 &&
                      filtered.every((l) => selected.has(l.id))
                    }
                    onChange={(e) =>
                      e.target.checked ? selectAllVisible() : deselectAll()
                    }
                  />
                </th>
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
                <th className="px-4 py-2 font-medium">Last Video</th>
                <th className="px-4 py-2 font-medium">Market</th>
                <th className="px-4 py-2 font-medium">Niche</th>
                <th className="px-4 py-2 font-medium">ICP</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Instagram</th>
                <th className="px-4 py-2 font-medium">Outreach</th>
                <th className="px-4 py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => (
                <tr
                  key={lead.id}
                  className={`border-b border-gray-100 last:border-b-0 hover:bg-gray-50 ${
                    deleting === lead.id ? "opacity-50" : ""
                  } ${selected.has(lead.id) ? "bg-gray-50" : ""}`}
                >
                  <td className="px-3 py-2.5 align-top">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-gray-300"
                      checked={selected.has(lead.id)}
                      onChange={() => toggleSelect(lead.id)}
                    />
                  </td>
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
                      {lead.source === "linkedin" && (
                        <span
                          className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700"
                          title="Imported from LinkedIn"
                        >
                          LinkedIn
                        </span>
                      )}
                      {lead.needs_review === 1 && (
                        <span
                          className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                          title={`Low-confidence match${lead.confidence != null ? ` (${lead.confidence}%)` : ""} — verify the channel`}
                        >
                          à vérifier
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 align-top tabular-nums text-gray-800">
                    {formatSubs(lead.subscribers)}
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <LastVideoBadge
                      lastVideoPublishedAt={lead.last_video_published_at}
                    />
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <MarketBadge market={lead.target_market} />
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
                        <VerifyBadge verified={lead.email_verified} />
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
                    <div className="flex flex-col gap-0.5">
                      <span
                        className={`inline-block w-fit rounded px-2 py-0.5 text-xs font-medium ${OUTREACH_STATUS_BADGE[lead.outreach_status]}`}
                      >
                        {OUTREACH_STATUS_LABEL[lead.outreach_status]}
                      </span>
                      {(lead.outreach_status === "dm_sent" ||
                        lead.outreach_status === "email_sent") &&
                        lead.last_contacted_at && (
                          <span className="text-xs text-gray-400">
                            sent {daysSince(lead.last_contacted_at)}d ago
                          </span>
                        )}
                      {lead.outreach_status === "follow_up" &&
                        lead.next_follow_up && (
                          <span className="text-xs text-orange-500">
                            relance {lead.next_follow_up.slice(0, 10)}
                          </span>
                        )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setPanelLead(lead)}
                        className="rounded px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
                        title="Open outreach panel"
                      >
                        Contact
                      </button>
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
                  <td colSpan={11} className="px-4 py-10 text-center text-sm text-gray-400">
                    No leads match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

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
          onSaved={(notes) => patchLead(notesFor.id, { notes })}
        />
      )}

      {panelLead && (
        <OutreachPanel
          lead={panelLead}
          onClose={() => setPanelLead(null)}
          onLeadPatch={(patch) => patchLead(panelLead.id, patch)}
        />
      )}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
      <h2 className="text-lg font-semibold text-gray-900">No leads yet</h2>
      <p className="text-sm text-gray-500">Run the scraper to import creators.</p>
    </div>
  );
}
