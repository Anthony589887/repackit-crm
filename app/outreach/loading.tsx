import { Skeleton } from "../components/Skeleton";

export default function OutreachLoading() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Outreach</h1>
        <p className="text-sm text-gray-500">
          Contact creators, track responses, manage follow-ups
        </p>
      </div>

      {/* Today */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="rounded-lg border border-gray-200 bg-gray-50 p-5"
          >
            <Skeleton className="mb-3 h-5 w-32" />
            {[0, 1, 2].map((j) => (
              <div
                key={j}
                className="flex items-center justify-between border-b border-gray-200 py-2 last:border-b-0"
              >
                <div className="flex-1">
                  <Skeleton className="mb-1 h-4 w-40" />
                  <Skeleton className="h-3 w-28" />
                </div>
                <Skeleton className="h-7 w-20" />
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Pipeline */}
      <section>
        <Skeleton className="mb-3 h-5 w-24" />
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </section>

      {/* Metrics */}
      <section>
        <Skeleton className="mb-3 h-5 w-20" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      </section>
    </div>
  );
}
