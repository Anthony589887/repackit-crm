import { Skeleton } from "./components/Skeleton";

export default function DashboardLoading() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">RepackIt CRM</h1>
        <p className="text-sm text-gray-500">
          YouTube Creator Distribution Engine
        </p>
      </div>

      {/* ICP cards */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5"
          >
            <Skeleton className="h-1 w-full" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>

      <Skeleton className="h-16" />

      {/* Outreach overview */}
      <div className="rounded-lg border border-gray-200 bg-white p-5">
        <Skeleton className="mb-2 h-5 w-40" />
        <Skeleton className="h-4 w-3/4" />
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>

      {/* Activity */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-lg border border-gray-200 bg-white p-5">
          <Skeleton className="mb-3 h-5 w-32" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="mb-2 h-6 w-full" />
          ))}
        </div>
        <div className="rounded-lg border border-gray-200 bg-white p-5">
          <Skeleton className="mb-3 h-5 w-40" />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="mb-2 h-6 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
