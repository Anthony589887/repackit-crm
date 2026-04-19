"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  classifyFromUi,
  isClaudeConfiguredAction,
} from "@/app/actions";

type Result = Awaited<ReturnType<typeof classifyFromUi>>;

export default function ClassifyButton({
  unclassifiedCount,
}: {
  unclassifiedCount: number;
}) {
  const [limit, setLimit] = useState("20");
  const [force, setForce] = useState(false);
  const [claudeAvailable, setClaudeAvailable] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  useEffect(() => {
    isClaudeConfiguredAction().then(setClaudeAvailable);
  }, []);

  function onRun() {
    setResult(null);
    startTransition(async () => {
      const r = await classifyFromUi(parseInt(limit, 10) || 20, force);
      setResult(r);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">
          <b>{unclassifiedCount}</b> unclassified leads
        </span>
        <span
          className={`ml-auto rounded px-1.5 py-0.5 text-xs font-medium ${
            claudeAvailable
              ? "bg-violet-100 text-violet-700"
              : "bg-gray-100 text-gray-500"
          }`}
        >
          {claudeAvailable ? "Claude ready" : "Claude off"}
        </span>
        <label className="flex items-center gap-1 text-gray-600">
          batch
          <input
            type="number"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            min="1"
            max="20"
            className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <input
            type="checkbox"
            checked={force}
            onChange={(e) => setForce(e.target.checked)}
            disabled={pending}
            className="h-3.5 w-3.5"
          />
          Force reclassify all
        </label>
        <button
          type="button"
          onClick={onRun}
          disabled={pending || !claudeAvailable}
          className="rounded-md border border-gray-300 bg-white px-4 py-1.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50"
        >
          {pending ? "Classifying..." : "Classify batch"}
        </button>
      </div>
      {!claudeAvailable && (
        <p className="text-xs text-gray-500">
          Claude not configured — set ANTHROPIC_API_KEY in .env.local (also on
          Vercel for prod).
        </p>
      )}
      {result && (
        <div className="flex flex-col gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          {result.skipped ? (
            <span className="text-yellow-700">
              Skipped: {result.reason ?? "unknown reason"}
            </span>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Processed: <b>{result.stats.processed}</b>
                </span>
                <span className="text-green-700">
                  Classified: <b>{result.stats.classified}</b>
                </span>
                <span className="text-red-500">
                  Errors: <b>{result.stats.errors}</b>
                </span>
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                {Object.entries(result.stats.byIcp).map(([icp, n]) => (
                  <span key={icp}>
                    {icp.toUpperCase()}: <b>{n}</b>
                  </span>
                ))}
              </div>
              {result.stats.details.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-xs text-gray-500">
                    Details ({result.stats.details.length})
                  </summary>
                  <ul className="mt-1 max-h-40 overflow-auto text-xs">
                    {result.stats.details.map((d, i) => (
                      <li key={i} className="truncate">
                        {d.channel_name} →{" "}
                        <b>{d.icp ?? "—"}</b> ({d.niche}
                        {d.sub_niche ? `/${d.sub_niche}` : ""})
                        <span className="ml-1 text-gray-400">
                          [{d.confidence}]
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
