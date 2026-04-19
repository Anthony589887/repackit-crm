"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  enrichFromUi,
  isApifyConfiguredAction,
} from "@/app/actions";

type Result = Awaited<ReturnType<typeof enrichFromUi>>;

export default function EnrichButton({ remaining }: { remaining: number }) {
  const [limit, setLimit] = useState("5");
  const [useApify, setUseApify] = useState(false);
  const [apifyAvailable, setApifyAvailable] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  useEffect(() => {
    isApifyConfiguredAction().then((ok) => {
      setApifyAvailable(ok);
      if (ok) setUseApify(true);
    });
  }, []);

  function onEnrich() {
    setResult(null);
    startTransition(async () => {
      const r = await enrichFromUi(parseInt(limit, 10) || 5, useApify);
      setResult(r);
      router.refresh();
    });
  }

  const maxLimit = useApify ? 10 : 5;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">
          <b>{remaining}</b> leads waiting to be enriched
        </span>
        <span
          className={`ml-auto rounded px-1.5 py-0.5 text-xs font-medium ${
            useApify
              ? "bg-emerald-100 text-emerald-700"
              : "bg-gray-100 text-gray-600"
          }`}
          title={
            useApify
              ? "Using Apify Instagram Profile Scraper"
              : "Using direct HTTP fetch (fragile, rate-limited)"
          }
        >
          {useApify ? "Apify" : "Direct"}
        </span>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <input
            type="checkbox"
            checked={useApify}
            onChange={(e) => setUseApify(e.target.checked)}
            disabled={!apifyAvailable || pending}
            className="h-3.5 w-3.5"
          />
          Use Apify
        </label>
        <label className="flex items-center gap-1 text-gray-600">
          batch
          <input
            type="number"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            min="1"
            max={maxLimit}
            className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        </label>
        <button
          type="button"
          onClick={onEnrich}
          disabled={pending || remaining === 0}
          className="rounded-md border border-gray-300 bg-white px-4 py-1.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50"
        >
          {pending ? "Enriching..." : "Enrich batch"}
        </button>
      </div>
      {!apifyAvailable && (
        <p className="text-xs text-gray-500">
          Apify not configured — set APIFY_API_TOKEN in .env.local to unlock
          reliable Instagram enrichment.
        </p>
      )}
      <p className="text-xs text-gray-500">
        {useApify
          ? "Apify batches up to 10 profiles in one run (~30-60s, fits serverless)."
          : "Direct fetch: batches of up to 5 (about 10s each)."}
      </p>
      {result && (
        <div className="flex flex-col gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Mode: <b>{result.mode}</b>
            </span>
            <span>
              Processed: <b>{result.processed}</b>
            </span>
            <span className="text-green-700">
              Emails: <b>+{result.emailsFound}</b>
            </span>
            {result.mode === "direct" && (
              <>
                <span className="text-pink-700">
                  Instagrams: <b>+{result.instagramsFound}</b>
                </span>
                <span>
                  LinkedIns: <b>+{result.linkedinsFound}</b>
                </span>
              </>
            )}
            <span>
              Websites: <b>+{result.websitesFound}</b>
            </span>
            <span className="text-gray-500">
              Remaining: <b>{result.remaining}</b>
            </span>
          </div>
          {result.mode === "direct" && result.emailsFound > 0 && (
            <div className="text-xs text-gray-500">
              Source: {result.emailsFromAbout} from About ·{" "}
              {result.emailsFromIg} from IG bio · {result.emailsFromWebsite}{" "}
              from website
            </div>
          )}
          {result.igRateLimited && (
            <div className="rounded bg-yellow-50 px-2 py-1 text-xs text-yellow-700">
              ⛔ Instagram rate limited — try again in a few minutes
            </div>
          )}
        </div>
      )}
    </div>
  );
}
