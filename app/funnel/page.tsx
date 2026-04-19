import FunnelClient from "../components/FunnelClient";
import PageTitle from "../components/PageTitle";

export const runtime = "nodejs";
export const revalidate = 30;

export default function FunnelPage() {
  return (
    <div className="flex flex-col gap-8">
      <PageTitle
        base="Funnel"
        subtitle="Sent > Replied > Positive > Call > Converted — 1 lead = 1 unit per stage"
      />
      <FunnelClient />
    </div>
  );
}
