"use client";

import { useState, useTransition } from "react";
import { updateStatus } from "@/app/actions";

export const STATUS_OPTIONS = [
  "new",
  "to_contact",
  "contacted",
  "responded",
  "converted",
  "rejected",
  "ignored",
] as const;

export type Status = (typeof STATUS_OPTIONS)[number];

export const STATUS_CLASS: Record<string, string> = {
  new: "text-gray-500",
  to_contact: "text-blue-600",
  contacted: "text-yellow-600",
  responded: "text-emerald-600",
  converted: "text-green-700 font-bold",
  rejected: "text-red-500",
  ignored: "text-slate-400",
};

export default function StatusSelect({
  id,
  initialStatus,
}: {
  id: number;
  initialStatus: string;
}) {
  const [status, setStatusState] = useState(initialStatus);
  const [, startTransition] = useTransition();

  function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value;
    const prev = status;
    setStatusState(next); // optimistic
    startTransition(async () => {
      try {
        await updateStatus(id, next);
      } catch {
        setStatusState(prev); // rollback
      }
    });
  }

  const cls = STATUS_CLASS[status] ?? "text-gray-700";

  return (
    <select
      value={status}
      onChange={onChange}
      className={`bg-transparent text-sm outline-none cursor-pointer hover:bg-gray-50 rounded px-1 py-0.5 ${cls}`}
    >
      {STATUS_OPTIONS.map((s) => (
        <option key={s} value={s} className="text-gray-900">
          {s}
        </option>
      ))}
    </select>
  );
}
