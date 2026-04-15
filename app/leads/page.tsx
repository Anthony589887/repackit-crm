import {
  getDistinctNiches,
  getIcpStats,
  getLeads,
} from "@/lib/db";
import type { Icp } from "@/lib/icp";
import LeadsTable from "../components/LeadsTable";
import IcpTabs from "../components/IcpTabs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normalizeIcp(
  v: string | undefined,
): Icp | "unclassified" | undefined {
  if (v === "icp1" || v === "icp2" || v === "icp3") return v;
  if (v === "unclassified") return "unclassified";
  return undefined;
}

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ icp?: string }>;
}) {
  const params = await searchParams;
  const icpFilter = normalizeIcp(params.icp);

  const [leads, niches, all, icp1, icp2, icp3, unclassified] = await Promise.all([
    getLeads(icpFilter ? { icp: icpFilter } : {}),
    getDistinctNiches(),
    getIcpStats("all"),
    getIcpStats("icp1"),
    getIcpStats("icp2"),
    getIcpStats("icp3"),
    getIcpStats("unclassified"),
  ]);

  const counts: Record<string, number> = {
    "": all.total,
    icp1: icp1.total,
    icp2: icp2.total,
    icp3: icp3.total,
    unclassified: unclassified.total,
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Leads</h1>
        <p className="text-sm text-gray-500">
          Filter and manage creators across ICPs
        </p>
      </div>

      <IcpTabs active={icpFilter ?? ""} counts={counts} />

      <LeadsTable leads={leads} niches={niches} />
    </div>
  );
}
