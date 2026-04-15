"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { enrichFromUi, type EnrichUiResult } from "@/app/actions";

export default function EnrichButton({ remaining }: { remaining: number }) {
  const [limit, setLimit] = useState("5");
  const [result, setResult] = useState<EnrichUiResult | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function onEnrich() {
    setResult(null);
    startTransition(async () => {
      const r = await enrichFromUi(parseInt(limit, 10) || 5);
      setResult(r);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">
          <b>{remaining}</b> leads waiting to be enriched
        </span>
        <label className="ml-auto flex items-center gap-1 text-gray-600">
          batch
          <input
            type="number"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            min="1"
            max="5"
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
      <p className="text-xs text-gray-500">
        Batches of up to 5 (about 10s each — fits serverless timeouts). Re-click
        to continue.
      </p>
      {result && (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Processed: <b>{result.processed}</b>
            </span>
            <span className="text-green-700">
              Emails: <b>+{result.emailsFound}</b>
            </span>
            <span className="text-pink-700">
              Instagrams: <b>+{result.instagramsFound}</b>
            </span>
            <span>
              LinkedIns: <b>+{result.linkedinsFound}</b>
            </span>
            {result.failed > 0 && (
              <span className="text-yellow-700">
                Failed (retry): <b>{result.failed}</b>
              </span>
            )}
            <span className="text-gray-500">
              Remaining: <b>{result.remaining}</b>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
