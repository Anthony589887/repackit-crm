"use client";

import { useState, useTransition } from "react";
import { updateLeadIcp } from "@/app/actions";
import { ICP_BADGE, ICP_LABELS, type Icp } from "@/lib/icp";

const OPTIONS: (Icp | "")[] = ["", "icp1", "icp2", "icp3"];

function labelFor(value: Icp | null): string {
  if (!value) return "—";
  return ICP_LABELS[value];
}

function badgeClass(value: Icp | null): string {
  if (!value) return "bg-gray-100 text-gray-500";
  return ICP_BADGE[value];
}

export default function IcpSelect({
  id,
  initialIcp,
}: {
  id: number;
  initialIcp: Icp | null;
}) {
  const [icp, setIcp] = useState<Icp | null>(initialIcp);
  const [, startTransition] = useTransition();

  function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value;
    const next: Icp | null = value === "" ? null : (value as Icp);
    const prev = icp;
    setIcp(next); // optimistic
    startTransition(async () => {
      try {
        await updateLeadIcp(id, next);
      } catch {
        setIcp(prev); // rollback
      }
    });
  }

  return (
    <div className="inline-flex items-center">
      <span
        className={`mr-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badgeClass(icp)}`}
      >
        {labelFor(icp)}
      </span>
      <select
        value={icp ?? ""}
        onChange={onChange}
        className="cursor-pointer rounded border border-transparent bg-transparent px-1 py-0.5 text-xs text-gray-500 hover:bg-gray-100"
        title="Change ICP"
      >
        {OPTIONS.map((o) => (
          <option key={o || "none"} value={o}>
            {o === "" ? "— (unclassified)" : `${o.toUpperCase()} — ${ICP_LABELS[o as Icp]}`}
          </option>
        ))}
      </select>
    </div>
  );
}
