import { getDistinctNiches, getLeads } from "@/lib/db";
import LeadsTable from "./components/LeadsTable";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function Home() {
  const [leads, niches] = await Promise.all([getLeads(), getDistinctNiches()]);

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="mx-auto max-w-7xl px-6 py-8">
        <LeadsTable leads={leads} niches={niches} />
      </main>
    </div>
  );
}
