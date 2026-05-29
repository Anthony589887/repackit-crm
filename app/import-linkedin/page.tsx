import PageTitle from "../components/PageTitle";
import LinkedinImportClient from "../components/LinkedinImportClient";

export const runtime = "nodejs";
// Per-page cap for the import Server Actions (Vercel Pro). The Apify run is
// polled (non-blocking), so each action call stays well under this.
export const maxDuration = 60;

export default function ImportLinkedinPage() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        base="Import LinkedIn"
        subtitle="Upload a Waalaxy CSV → find each prospect's YouTube channel → classify"
      />
      <LinkedinImportClient />
    </div>
  );
}
