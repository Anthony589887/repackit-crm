"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  getCategoriesAction,
  scrapeCategoryFromUi,
  scrapeFromUi,
  scrapeIcpFromUi,
  type ScrapeUiResult,
} from "@/app/actions";
import type { ScrapingCategory } from "@/lib/categories";

const ICP_OPTIONS = [
  { value: "", label: "Auto-assign" },
  { value: "icp1", label: "ICP1 — Entrepreneur" },
  { value: "icp2", label: "ICP2 — Established" },
  { value: "icp3", label: "ICP3 — Mid-Tier" },
];

type IcpKey = "icp1" | "icp2" | "icp3";

const ICP_LABEL: Record<IcpKey, string> = {
  icp1: "ICP1 — Entrepreneurs",
  icp2: "ICP2 — Established",
  icp3: "ICP3 — Mid-Tier",
};

export default function ScrapeForm({ niches }: { niches: string[] }) {
  const router = useRouter();
  const [categories, setCategories] = useState<ScrapingCategory[]>([]);
  const [showCustom, setShowCustom] = useState(false);

  useEffect(() => {
    getCategoriesAction().then(setCategories);
  }, []);

  const byIcp: Record<IcpKey, ScrapingCategory[]> = {
    icp1: categories.filter((c) => c.icp === "icp1"),
    icp2: categories.filter((c) => c.icp === "icp2"),
    icp3: categories.filter((c) => c.icp === "icp3"),
  };

  // Mode 1: by ICP (sequential in the UI, one category per server action call)
  const [icpPending, setIcpPending] = useState<IcpKey | null>(null);
  const [icpProgress, setIcpProgress] = useState<string>("");
  const [icpTotalNew, setIcpTotalNew] = useState<number>(0);

  async function runScrapeIcp(icp: IcpKey) {
    setIcpPending(icp);
    setIcpProgress(`Starting ICP ${icp.toUpperCase()}…`);
    setIcpTotalNew(0);
    let remainingIds: string[] | undefined = undefined;
    let totalNew = 0;
    while (true) {
      const step = await scrapeIcpFromUi(icp, remainingIds);
      if (!step.doneCategory) break;
      totalNew += step.doneCategory.newLeads;
      setIcpTotalNew(totalNew);
      setIcpProgress(
        `[${step.position}/${step.totalCategories}] ${step.doneCategory.categoryName} — ${step.doneCategory.newLeads} new`,
      );
      if (step.remainingCategoryIds.length === 0) break;
      remainingIds = step.remainingCategoryIds;
    }
    setIcpProgress(
      `✅ ${icp.toUpperCase()} complete: ${totalNew} new leads across all categories`,
    );
    setIcpPending(null);
    router.refresh();
  }

  // Mode 2: single category
  const [catId, setCatId] = useState("");
  const [catPending, startCatTransition] = useTransition();
  const [catResult, setCatResult] = useState<
    Awaited<ReturnType<typeof scrapeCategoryFromUi>> | null
  >(null);

  function runScrapeCategory() {
    if (!catId) return;
    setCatResult(null);
    startCatTransition(async () => {
      const r = await scrapeCategoryFromUi(catId);
      setCatResult(r);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Mode 1 — Scrape by ICP */}
      <div className="flex flex-col gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          Scrape by ICP (full taxonomy)
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(["icp1", "icp2", "icp3"] as IcpKey[]).map((icp) => (
            <button
              key={icp}
              type="button"
              onClick={() => runScrapeIcp(icp)}
              disabled={icpPending !== null}
              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50"
            >
              {icpPending === icp ? "Running…" : `Scrape ${ICP_LABEL[icp]}`}
              <span className="ml-1 text-xs text-gray-500">
                ({byIcp[icp].length} cat)
              </span>
            </button>
          ))}
        </div>
        <p className="text-xs text-yellow-700">
          ⚠️ Each ICP uses ~{(byIcp.icp1.length || 1) * 500}–
          {(byIcp.icp3.length || 1) * 500} of your 10,000 daily YouTube API
          quota.
        </p>
        {icpProgress && (
          <p className="text-xs text-gray-600">
            {icpProgress}
            {icpTotalNew > 0 && (
              <span className="ml-2 text-green-700">
                · +{icpTotalNew} new so far
              </span>
            )}
          </p>
        )}
      </div>

      {/* Mode 2 — Single category */}
      <div className="flex flex-col gap-2 border-t border-gray-100 pt-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          Scrape single category
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={catId}
            onChange={(e) => setCatId(e.target.value)}
            disabled={catPending}
            className="flex-1 min-w-[220px] rounded-md border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">Select a category…</option>
            {(["icp1", "icp2", "icp3"] as IcpKey[]).map((icp) => (
              <optgroup key={icp} label={`── ${ICP_LABEL[icp]} ──`}>
                {byIcp[icp].map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            onClick={runScrapeCategory}
            disabled={!catId || catPending}
            className="rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
          >
            {catPending ? "Scraping…" : "Scrape Category"}
          </button>
        </div>
        {catResult && (
          <div className="rounded-md border border-gray-200 bg-gray-50 p-2 text-xs text-gray-700">
            {catResult.error ? (
              <span className="text-red-600">❌ {catResult.error}</span>
            ) : (
              <span>
                <b>{catResult.categoryName}</b>: {catResult.queriesRun} queries,{" "}
                {catResult.found} channels found, {catResult.inRange} in range,{" "}
                <span className="text-green-700">
                  {catResult.newLeads} new
                </span>
                , {catResult.skipped} skipped
              </span>
            )}
          </div>
        )}
      </div>

      {/* Mode 3 — Custom search */}
      <div className="border-t border-gray-100 pt-4">
        <button
          type="button"
          onClick={() => setShowCustom((s) => !s)}
          className="text-xs text-gray-500 hover:text-gray-900 hover:underline"
        >
          {showCustom ? "Hide" : "Custom search (outside taxonomy)"} →
        </button>
        {showCustom && <CustomSearchForm niches={niches} />}
      </div>
    </div>
  );
}

function CustomSearchForm({ niches }: { niches: string[] }) {
  const [query, setQuery] = useState("");
  const [niche, setNiche] = useState("");
  const [customNiche, setCustomNiche] = useState("");
  const [icp, setIcp] = useState("");
  const [minSubs, setMinSubs] = useState("1000");
  const [maxSubs, setMaxSubs] = useState("");
  const [result, setResult] = useState<ScrapeUiResult | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const effectiveNiche =
      niche === "__custom" ? customNiche.trim() : niche.trim();
    if (!query.trim() || !effectiveNiche) return;
    setResult(null);
    startTransition(async () => {
      const r = await scrapeFromUi(
        query.trim(),
        effectiveNiche,
        icp === "" ? undefined : (icp as "icp1" | "icp2" | "icp3"),
        parseInt(minSubs, 10) || 0,
        parseInt(maxSubs, 10) || 0,
      );
      setResult(r);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          placeholder='Keyword (e.g. "piano tutorial")'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="flex-1 min-w-[200px] rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-gray-500"
          required
          disabled={pending}
        />
        <select
          value={niche}
          onChange={(e) => setNiche(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
          disabled={pending}
          required
        >
          <option value="" disabled>
            Niche...
          </option>
          {niches.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
          <option value="__custom">+ New niche...</option>
        </select>
        {niche === "__custom" && (
          <input
            type="text"
            placeholder="new-niche-slug"
            value={customNiche}
            onChange={(e) => setCustomNiche(e.target.value)}
            className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        )}
        <select
          value={icp}
          onChange={(e) => setIcp(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-gray-500"
          disabled={pending}
        >
          {ICP_OPTIONS.map((o) => (
            <option key={o.value || "auto"} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1 text-gray-600">
          min
          <input
            type="number"
            value={minSubs}
            onChange={(e) => setMinSubs(e.target.value)}
            placeholder="0"
            className="w-24 rounded-md border border-gray-300 px-2 py-1 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        </label>
        <label className="flex items-center gap-1 text-gray-600">
          max
          <input
            type="number"
            value={maxSubs}
            onChange={(e) => setMaxSubs(e.target.value)}
            placeholder="∞"
            className="w-24 rounded-md border border-gray-300 px-2 py-1 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        </label>
        <span className="text-xs text-gray-400">subscribers</span>
        <button
          type="submit"
          disabled={pending}
          className="ml-auto rounded-md bg-gray-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
        >
          {pending ? "Searching YouTube..." : "Search YouTube"}
        </button>
      </div>

      {result && (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm">
          {result.error ? (
            <span className="text-red-600">❌ {result.error}</span>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-gray-700">
              <span>
                Found <b>{result.found}</b> channels
              </span>
              <span>
                In range: <b>{result.inRange}</b>
              </span>
              <span className="text-green-700">
                Imported: <b>{result.imported}</b>
              </span>
              <span className="text-gray-500">
                Skipped (dup): <b>{result.skipped}</b>
              </span>
              <span>
                Email: <b>{result.withEmail}</b>
              </span>
              <span>
                IG: <b>{result.withInstagram}</b>
              </span>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
