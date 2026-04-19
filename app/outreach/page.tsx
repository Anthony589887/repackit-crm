import { getOutreachDashboardMulti } from "@/app/actions";
import OutreachClient from "./OutreachClient";

export const runtime = "nodejs";
export const revalidate = 30;

export default async function OutreachPage() {
  const data = await getOutreachDashboardMulti();
  return <OutreachClient data={data} />;
}
