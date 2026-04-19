"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  isZeroBounceConfiguredAction,
  verifyEmailsFromUi,
} from "@/app/actions";

type Result = Awaited<ReturnType<typeof verifyEmailsFromUi>>;

export default function VerifyButton({
  unverifiedCount,
}: {
  unverifiedCount: number;
}) {
  const [limit, setLimit] = useState("20");
  const [zbAvailable, setZbAvailable] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  useEffect(() => {
    isZeroBounceConfiguredAction().then(setZbAvailable);
  }, []);

  function onRun() {
    setResult(null);
    startTransition(async () => {
      const r = await verifyEmailsFromUi(parseInt(limit, 10) || 20);
      setResult(r);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">
          <b>{unverifiedCount}</b> unverified emails
        </span>
        <span
          className={`ml-auto rounded px-1.5 py-0.5 text-xs font-medium ${
            zbAvailable
              ? "bg-emerald-100 text-emerald-700"
              : "bg-gray-100 text-gray-500"
          }`}
        >
          {zbAvailable ? "ZeroBounce ready" : "ZeroBounce off"}
        </span>
        <label className="flex items-center gap-1 text-gray-600">
          batch
          <input
            type="number"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            min="1"
            max="100"
            className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm outline-none focus:border-gray-500"
            disabled={pending}
          />
        </label>
        <button
          type="button"
          onClick={onRun}
          disabled={pending || !zbAvailable || unverifiedCount === 0}
          className="rounded-md border border-gray-300 bg-white px-4 py-1.5 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50"
        >
          {pending ? "Verifying..." : "Verify unverified emails"}
        </button>
      </div>
      {!zbAvailable && (
        <p className="text-xs text-gray-500">
          Configure ZEROBOUNCE_API_KEY in .env.local (and on Vercel for prod).
          Free tier: 100 verifications/month.
        </p>
      )}
      {result && (
        <div className="flex flex-col gap-1 rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          {result.skipped ? (
            <span className="text-yellow-700">
              Skipped: {result.reason ?? "unknown reason"}
            </span>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Processed: <b>{result.processed}</b>
                </span>
                <span className="text-green-700">
                  Valid: <b>{result.valid}</b>
                </span>
                <span className="text-red-600">
                  Invalid: <b>{result.invalid}</b> (removed)
                </span>
                <span className="text-orange-600">
                  Catch-all: <b>{result.catchAll}</b>
                </span>
                <span className="text-gray-500">
                  Unknown: <b>{result.unknown}</b>
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
