import { Skeleton } from "../components/Skeleton";

export default function LeadsLoading() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Leads</h1>
        <p className="text-sm text-gray-500">
          Filter and manage creators across ICPs
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-8 w-36" />
        ))}
      </div>

      {/* Stats bar */}
      <Skeleton className="h-6 w-1/2" />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-gray-200 bg-white p-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-36" />
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-md border border-gray-200 bg-white">
        <div className="grid grid-cols-9 gap-3 border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs uppercase text-gray-500">
          <div>Sel</div>
          <div>Channel</div>
          <div>Subs</div>
          <div>Niche</div>
          <div>ICP</div>
          <div>Email</div>
          <div>Instagram</div>
          <div>Outreach</div>
          <div className="text-right">Actions</div>
        </div>
        {Array.from({ length: 10 }).map((_, i) => (
          <div
            key={i}
            className="grid grid-cols-9 items-center gap-3 border-b border-gray-100 px-4 py-3 last:border-b-0"
          >
            <Skeleton className="h-4 w-4" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-5 w-16" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-5 w-16" />
            <Skeleton className="ml-auto h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
