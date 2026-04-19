"use client";

import {
  FUNNEL_STAGES,
  formatPct,
  overallConversion,
  stepConversion,
  type FunnelStageCounts,
} from "@/lib/funnel";

// Simple horizontal 5-stage tunnel. Widths are scaled to the stage count
// relative to the largest (Sent), so you get the classic "pouring funnel"
// visual without any SVG.
//
// Under each pillar: step conversion vs previous stage (e.g. Replied / Sent).
// Bottom-right: overall conversion Sent -> Converted.

const STAGE_BAR_COLORS: Record<keyof FunnelStageCounts, string> = {
  sent: "bg-sky-100 text-sky-900 border-sky-200",
  replied: "bg-indigo-100 text-indigo-900 border-indigo-200",
  positive_reply: "bg-emerald-100 text-emerald-900 border-emerald-200",
  call_booked: "bg-amber-100 text-amber-900 border-amber-200",
  converted: "bg-green-200 text-green-900 border-green-300",
};

export default function FunnelTunnel({
  counts,
}: {
  counts: FunnelStageCounts;
}) {
  const top = Math.max(counts.sent, 1);
  const ratio = (n: number) => Math.max(0.1, n / top);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-5">
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-gray-900">Tunnel</h2>
        <div className="text-xs text-gray-500">
          Overall conversion:{" "}
          <span className="font-semibold text-gray-900">
            {formatPct(overallConversion(counts), 1)}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {FUNNEL_STAGES.map((stage, i) => {
          const count = counts[stage.key];
          const prev = i === 0 ? count : counts[FUNNEL_STAGES[i - 1].key];
          const step = i === 0 ? null : stepConversion(count, prev);
          const w = ratio(count);
          return (
            <div key={stage.key} className="flex items-center gap-4">
              <div
                className="flex-shrink-0 text-right text-xs font-medium uppercase tracking-wide text-gray-500"
                style={{ width: "100px" }}
              >
                {stage.label}
              </div>
              <div className="relative flex-1">
                <div
                  className={`flex h-10 items-center justify-between rounded-md border px-3 ${STAGE_BAR_COLORS[stage.key]}`}
                  style={{ width: `${w * 100}%`, minWidth: "72px" }}
                >
                  <span className="text-lg font-bold tabular-nums">{count}</span>
                  {i > 0 && (
                    <span className="text-xs font-medium opacity-80">
                      {formatPct(step)} of prev
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {counts.sent === 0 && (
        <p className="mt-4 text-xs text-gray-500">
          No outreach events yet. Metrics will populate as you log
          &quot;Mark as sent&quot; / &quot;Log response&quot; from the Outreach
          panel.
        </p>
      )}
    </div>
  );
}
