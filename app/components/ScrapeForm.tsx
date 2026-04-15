"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { scrapeFromUi, type ScrapeUiResult } from "@/app/actions";

const ICP_OPTIONS = [
  { value: "", label: "Auto-assign" },
  { value: "icp1", label: "ICP1 — Entrepreneur" },
  { value: "icp2", label: "ICP2 — Established" },
  { value: "icp3", label: "ICP3 — Mid-Tier" },
];

export default function ScrapeForm({ niches }: { niches: string[] }) {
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
    const effectiveNiche = niche === "__custom" ? customNiche.trim() : niche.trim();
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
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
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
