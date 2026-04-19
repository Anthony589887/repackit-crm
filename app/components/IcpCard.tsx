import Link from "next/link";
import type { IcpStats } from "@/lib/db";
import { ICP_LONG_LABELS, ICP_RANGES, type Icp } from "@/lib/icp";

const ACCENTS: Record<Icp | "unclassified", { bar: string; title: string; emoji: string }> = {
  icp1: { bar: "bg-orange-500", title: "text-orange-700", emoji: "🎯" },
  icp2: { bar: "bg-blue-500", title: "text-blue-700", emoji: "🏆" },
  icp3: { bar: "bg-green-500", title: "text-green-700", emoji: "🌱" },
  unclassified: { bar: "bg-gray-400", title: "text-gray-600", emoji: "❓" },
};

export default function IcpCard({
  icp,
  stats,
}: {
  icp: Icp;
  stats: IcpStats;
}) {
  const accent = ACCENTS[icp];
  const pctEmail = stats.total
    ? Math.round((stats.withEmail / stats.total) * 100)
    : 0;
  const pctIg = stats.total
    ? Math.round((stats.withInstagram / stats.total) * 100)
    : 0;
  const contacted = stats.byStatus.contacted ?? 0;
  const responded = stats.byStatus.responded ?? 0;
  const converted = stats.byStatus.converted ?? 0;

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className={`h-1 ${accent.bar}`} />
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div>
          <div className={`text-xs font-semibold uppercase tracking-wide ${accent.title}`}>
            {accent.emoji} {icp.toUpperCase()} — {ICP_LONG_LABELS[icp]}
          </div>
          <div className="mt-0.5 text-xs text-gray-500">{ICP_RANGES[icp]}</div>
        </div>

        <div className="flex-1">
          <div className="text-3xl font-bold text-gray-900">{stats.total}</div>
          <div className="text-xs text-gray-500">leads</div>
        </div>

        <div className="space-y-1 text-sm text-gray-700">
          <div>
            <span className="font-medium">{stats.withEmail}</span>
            <span className="text-gray-500"> with email ({pctEmail}%)</span>
            {stats.withVerifiedEmail > 0 && (
              <span className="ml-1 text-green-700">
                · {stats.withVerifiedEmail} verified
              </span>
            )}
          </div>
          <div>
            <span className="font-medium">{stats.withInstagram}</span>
            <span className="text-gray-500"> with Instagram ({pctIg}%)</span>
          </div>
        </div>

        <div className="text-xs text-gray-500">
          {contacted} contacted · {responded} responded · {converted} converted
        </div>

        <Link
          href={`/leads?icp=${icp}`}
          className="mt-1 text-sm font-medium text-gray-700 hover:text-gray-900"
        >
          View Leads →
        </Link>
      </div>
    </div>
  );
}

export function UnclassifiedCard({ stats }: { stats: IcpStats }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-dashed border-gray-300 bg-gray-50">
      <div className="flex flex-1 items-center justify-between gap-3 p-5">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            ❓ Unclassified
          </div>
          <div className="mt-1 text-2xl font-bold text-gray-700">
            {stats.total}
          </div>
          <div className="text-xs text-gray-500">leads to triage</div>
        </div>
        <Link
          href="/leads?icp=unclassified"
          className="text-sm font-medium text-gray-700 hover:text-gray-900"
        >
          Review →
        </Link>
      </div>
    </div>
  );
}
