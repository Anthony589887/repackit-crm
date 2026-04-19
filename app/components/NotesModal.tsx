"use client";

import { useEffect, useState } from "react";
import { updateNotes } from "@/app/actions";

export default function NotesModal({
  id,
  channelName,
  initialNotes,
  onClose,
  onSaved,
}: {
  id: number;
  channelName: string;
  initialNotes: string | null;
  onClose: () => void;
  onSaved?: (notes: string) => void;
}) {
  const [value, setValue] = useState(initialNotes ?? "");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function onSave() {
    // Optimistic: close immediately, fire-and-forget the save.
    const text = value;
    onSaved?.(text);
    onClose();
    // Don't await — let it run in the background.
    void updateNotes(id, text).catch(() => {
      // best-effort; if it fails the user will see stale data on next fetch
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
            className="rounded-md bg-gray-900 px-3 py-1.5 text-sm text-white hover:bg-gray-800"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
