"use client";

import Link from "next/link";

const TABS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "icp1", label: "ICP1 — Entrepreneurs" },
  { value: "icp2", label: "ICP2 — Established" },
  { value: "icp3", label: "ICP3 — Mid-Tier" },
  { value: "unclassified", label: "Unclassified" },
];

export default function IcpTabs({
  active,
  counts,
}: {
  active: string;
  counts: Record<string, number>;
}) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-gray-200">
      {TABS.map((t) => {
        const href = t.value ? `/leads?icp=${t.value}` : "/leads";
        const isActive = active === t.value;
        const count = counts[t.value] ?? 0;
        return (
          <Link
            key={t.value || "all"}
            href={href}
            className={
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors " +
              (isActive
                ? "border-gray-900 font-medium text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-900")
            }
          >
            {t.label}{" "}
            <span
              className={
                "ml-1 rounded px-1.5 py-0.5 text-xs " +
                (isActive
                  ? "bg-gray-900 text-white"
                  : "bg-gray-100 text-gray-500")
              }
            >
              {count}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
