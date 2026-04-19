"use client";

import {
  FUNNEL_STAGES,
  formatPct,
  overallConversion,
  type FunnelStageCounts,
} from "@/lib/funnel";

interface BreakdownRow {
  group: string;
  counts: FunnelStageCounts;
}

// Reusable breakdown table. Rows are sorted (upstream) by Sent desc.
export default function FunnelBreakdown({
  title,
  groupLabel,
  rows,
  emptyMessage,
}: {
  title: string;
  groupLabel: string;
  rows: BreakdownRow[];
  emptyMessage: string;
}) {
  if (rows.length === 0) {
    return (
      <section className="rounded-lg border border-gray-200 bg-white p-5">
        <h3 className="mb-2 text-sm font-semibold text-gray-700">{title}</h3>
        <p className="text-xs text-gray-500">{emptyMessage}</p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5">
      <h3 className="mb-3 text-sm font-semibold text-gray-700">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="py-2 pr-3 font-medium">{groupLabel}</th>
              {FUNNEL_STAGES.map((s) => (
                <th key={s.key} className="py-2 pr-3 text-right font-medium">
                  {s.label}
                </th>
              ))}
              <th className="py-2 text-right font-medium">Conv %</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => {
              const conv = overallConversion(r.counts);
              return (
                <tr key={r.group}>
                  <td className="py-2 pr-3 font-medium text-gray-800">
                    {r.group}
                  </td>
                  {FUNNEL_STAGES.map((s) => (
                    <td
                      key={s.key}
                      className="py-2 pr-3 text-right tabular-nums text-gray-700"
                    >
                      {r.counts[s.key]}
                    </td>
                  ))}
                  <td className="py-2 text-right tabular-nums font-semibold text-gray-900">
                    {formatPct(conv, 1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
