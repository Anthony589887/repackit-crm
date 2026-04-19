import { getDistinctNiches, getLeads } from "@/lib/db";
import LeadsTable from "../components/LeadsTable";
import PageTitle from "../components/PageTitle";

export const runtime = "nodejs";
export const revalidate = 30;

export default async function LeadsPage() {
  const [leads, niches] = await Promise.all([getLeads({}), getDistinctNiches()]);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        base="Leads"
        subtitle="Filter and manage creators across ICPs"
      />

      <LeadsTable leads={leads} niches={niches} />
    </div>
  );
}
