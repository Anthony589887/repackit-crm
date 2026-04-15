"use client";

import { useEffect, useState, useTransition } from "react";
import { updateNotes } from "@/app/actions";
import { useRouter } from "next/navigation";

export default function NotesModal({
  id,
  channelName,
  initialNotes,
  onClose,
}: {
  id: number;
  channelName: string;
  initialNotes: string | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initialNotes ?? "");
  const [, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const router = useRouter();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function onSave() {
    setSaving(true);
    startTransition(async () => {
      await updateNotes(id, value);
      router.refresh();
      setSaving(false);
      onClose();
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-base font-semibold text-gray-900">
          Notes — <span className="font-normal text-gray-600">{channelName}</span>
        </h2>
        <textarea
          className="w-full rounded-md border border-gray-300 p-2 text-sm outline-none focus:border-gray-500"
          rows={4}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Add notes about this lead..."
          autoFocus
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="rounded-md bg-gray-900 px-3 py-1.5 text-sm text-white hover:bg-gray-800 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
