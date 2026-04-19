"use client";

import { useEffect, useState, useTransition } from "react";
import type { Lead, OutreachEvent, OutreachStatus } from "@/lib/db";
import type { MessageTemplate } from "@/lib/templates";
import {
  fillTemplateAction,
  getLeadTimeline,
  getTemplates,
  logOutreachEvent,
} from "@/app/actions";
import { EVENT_TYPE_BADGE } from "@/lib/outreachStatus";
import { ICP_BADGE, ICP_LABELS, type Icp } from "@/lib/icp";
import { MarketBadge, LanguageBadge } from "./MarketFilter";

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function formatDate(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type ResponseOutcome =
  | "positive"
  | "neutral"
  | "not_interested"
  | "not_now"
  | "no_response";

const REJECTION_REASONS: { value: string; label: string }[] = [
  { value: "too_expensive", label: "Too expensive" },
  { value: "has_tool", label: "Already has a tool" },
  { value: "not_interested", label: "Not interested in packaging" },
  { value: "no_trust_ai", label: "Don't trust AI" },
  { value: "other", label: "Other" },
];

export default function OutreachPanel({
  lead,
  onClose,
  onLeadPatch,
}: {
  lead: Lead;
  onClose: () => void;
  onLeadPatch?: (patch: Partial<Lead>) => void;
}) {
  const [, startTransition] = useTransition();
  const nowIso = () => new Date().toISOString();

  // Compose section
  const [channel, setChannel] = useState<"instagram" | "email">(
    lead.email ? "email" : "instagram",
  );
  const [availableTemplates, setAvailableTemplates] = useState<
    MessageTemplate[]
  >([]);
  const [templateId, setTemplateId] = useState<string>("");
  const [subject, setSubject] = useState<string>("");
  const [body, setBody] = useState<string>("");
  const [copied, setCopied] = useState(false);

  // Response section
  const [responseText, setResponseText] = useState("");
  const [outcome, setOutcome] = useState<ResponseOutcome>("positive");
  const [rejectionReason, setRejectionReason] = useState("too_expensive");
  const [notNowDate, setNotNowDate] = useState("");

  // Follow-up section
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpTemplateId, setFollowUpTemplateId] = useState("");
  const [followUpPreview, setFollowUpPreview] = useState("");

  // Notes
  const [noteText, setNoteText] = useState("");

  // History
  const [events, setEvents] = useState<OutreachEvent[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  // Load templates on channel/language change. Filter is strict on language
  // so we never surface EN templates for a FR lead by accident.
  useEffect(() => {
    let cancelled = false;
    getTemplates(lead.icp, channel, lead.language).then((t) => {
      if (cancelled) return;
      setAvailableTemplates(t);
      const first = t[0];
      if (first) {
        setTemplateId(first.id);
      } else {
        setTemplateId("");
        setSubject("");
        setBody("");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [channel, lead.icp, lead.language]);

  // Fill template on selection change
  useEffect(() => {
    if (!templateId) return;
    let cancelled = false;
    fillTemplateAction(templateId, lead.id, channel).then((filled) => {
      if (cancelled || !filled) return;
      setBody(filled.body);
      setSubject(filled.subject ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [templateId, lead.id, channel]);

  // Load history
  const reloadHistory = () => {
    setLoadingHistory(true);
    getLeadTimeline(lead.id).then((e) => {
      setEvents(e);
      setLoadingHistory(false);
    });
  };
  useEffect(() => {
    reloadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id]);

  // Follow-up template preview
  useEffect(() => {
    if (!followUpTemplateId) {
      setFollowUpPreview("");
      return;
    }
    let cancelled = false;
    fillTemplateAction(followUpTemplateId, lead.id, channel).then((f) => {
      if (cancelled || !f) return;
      setFollowUpPreview(f.body);
    });
    return () => {
      cancelled = true;
    };
  }, [followUpTemplateId, lead.id, channel]);

  // ESC to close
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function copyToClipboard() {
    const text = subject ? `${subject}\n\n${body}` : body;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  // Guard rail: a "sent" event with an empty or trivial body pollutes the
  // outreach_events table and breaks the funnel report. We require a real
  // message (>= 20 chars after trim) before the button is clickable.
  const MIN_BODY_CHARS = 20;
  const canMarkAsSent = body.trim().length >= MIN_BODY_CHARS;

  function markAsSent() {
    if (!canMarkAsSent) return; // UI already disables the button
    const evType = channel === "instagram" ? "dm_sent" : "email_sent";
    const newStatus: OutreachStatus = evType;
    // Resolve the currently-selected template, if any. A non-empty
    // templateId attributes the send to that template (even if the user
    // then edited the body text — partial attribution is still useful for
    // funnel metrics). Empty templateId = "Custom message" bucket.
    const chosen = templateId
      ? availableTemplates.find((t) => t.id === templateId)
      : undefined;
    const eventTemplateId = chosen?.id ?? null;
    const eventTemplateLanguage = chosen?.language ?? null;
    // Optimistic parent update
    onLeadPatch?.({
      outreach_status: newStatus,
      last_contacted_at: nowIso(),
      outreach_channel: channel,
      total_touchpoints: (lead.total_touchpoints ?? 0) + 1,
    });
    startTransition(async () => {
      await logOutreachEvent(lead.id, {
        event_type: evType,
        channel,
        message_sent: subject ? `${subject}\n\n${body}` : body,
        template_id: eventTemplateId,
        template_language: eventTemplateLanguage,
      });
      reloadHistory();
    });
  }

  function logResponse() {
    if (!responseText.trim() && outcome !== "no_response") return;
    // Optimistic parent update based on outcome
    if (outcome !== "no_response") {
      const patch: Partial<Lead> = {
        outreach_status: "responded",
        last_response_at: nowIso(),
      };
      if (outcome === "not_interested") patch.outreach_status = "rejected";
      else if (outcome === "not_now") {
        patch.outreach_status = "follow_up";
        patch.next_follow_up = notNowDate || null;
      }
      onLeadPatch?.(patch);
    }
    startTransition(async () => {
      if (outcome !== "no_response") {
        await logOutreachEvent(lead.id, {
          event_type: "response_received",
          channel,
          response_text: responseText,
        });
      }
      if (outcome === "not_interested") {
        await logOutreachEvent(lead.id, {
          event_type: "rejected",
          channel,
          rejection_reason: rejectionReason,
          response_text: responseText,
        });
      } else if (outcome === "not_now") {
        await logOutreachEvent(lead.id, {
          event_type: "follow_up_scheduled",
          channel,
          follow_up_date: notNowDate || null,
          response_text: responseText,
        });
      }
      setResponseText("");
      reloadHistory();
    });
  }

  function scheduleFollowUp() {
    if (!followUpDate) return;
    onLeadPatch?.({
      outreach_status: "follow_up",
      next_follow_up: followUpDate,
    });
    startTransition(async () => {
      await logOutreachEvent(lead.id, {
        event_type: "follow_up_scheduled",
        channel,
        follow_up_date: followUpDate,
        message_sent: followUpPreview || null,
      });
      setFollowUpDate("");
      setFollowUpTemplateId("");
      reloadHistory();
    });
  }

  function addNote() {
    if (!noteText.trim()) return;
    const text = noteText;
    setNoteText("");
    startTransition(async () => {
      await logOutreachEvent(lead.id, {
        event_type: "note",
        note: text,
      });
      reloadHistory();
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-gray-200 bg-white px-5 py-4">
          <div className="flex items-start justify-between">
            <div className="min-w-0 flex-1">
              <a
                href={lead.channel_url}
                target="_blank"
                rel="noopener noreferrer"
                className="block truncate text-xl font-bold text-gray-900 hover:underline"
              >
                {lead.channel_name}
              </a>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span>{formatSubs(lead.subscribers)} subs</span>
                <span>·</span>
                <span>{lead.niche}</span>
                {lead.sub_niche && (
                  <>
                    <span>/</span>
                    <span>{lead.sub_niche}</span>
                  </>
                )}
                {lead.icp && (
                  <>
                    <span>·</span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${ICP_BADGE[lead.icp as Icp]}`}
                    >
                      {ICP_LABELS[lead.icp as Icp]}
                    </span>
                  </>
                )}
                <MarketBadge market={lead.target_market} />
                <LanguageBadge language={lead.language} />
              </div>
              <div className="mt-2 flex items-center gap-3 text-xs">
                {lead.email && (
                  <a
                    href={`mailto:${lead.email}`}
                    className="text-gray-700 hover:underline"
                  >
                    📧 {lead.email}
                  </a>
                )}
                {lead.instagram_handle && (
                  <a
                    href={
                      lead.instagram_url ??
                      `https://instagram.com/${lead.instagram_handle}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-pink-600 hover:underline"
                  >
                    📸 @{lead.instagram_handle}
                  </a>
                )}
                {lead.linkedin_url && (
                  <a
                    href={lead.linkedin_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    💼 LinkedIn
                  </a>
                )}
              </div>
              <div className="mt-3">
                <a
                  href="https://app.repackit.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-800"
                >
                  Scan on RepackIt →
                </a>
              </div>
            </div>
            <button
              onClick={onClose}
              className="ml-4 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Compose */}
        <Section title="Compose">
          <div className="flex gap-2">
            <select
              value={channel}
              onChange={(e) =>
                setChannel(e.target.value as "instagram" | "email")
              }
              className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            >
              <option value="instagram">Instagram DM</option>
              <option value="email">Email</option>
            </select>
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            >
              {availableTemplates.length === 0 ? (
                <option value="">
                  No {lead.language.toUpperCase()} templates available
                </option>
              ) : (
                availableTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))
              )}
            </select>
          </div>
          {availableTemplates.length === 0 && (
            <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
              No {lead.language.toUpperCase()} templates yet. Create one in
              <code className="mx-1 rounded bg-amber-100 px-1">
                lib/templates.ts
              </code>
              with <code>language: &quot;{lead.language}&quot;</code>.
            </p>
          )}
          {channel === "email" && (
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="mt-2 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            />
          )}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={8}
            placeholder="Message"
            className="mt-2 w-full rounded-md border border-gray-300 p-2 font-mono text-xs"
          />
          <div className="mt-2 flex gap-2">
            <button
              onClick={copyToClipboard}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            >
              {copied ? "Copied ✓" : "Copy message"}
            </button>
            <button
              onClick={markAsSent}
              disabled={!canMarkAsSent}
              title={
                canMarkAsSent
                  ? "Log this as sent and advance the lead's outreach status"
                  : `Compose a message before marking as sent (min ${MIN_BODY_CHARS} chars)`
              }
              className="rounded-md bg-gray-900 px-3 py-1.5 text-sm text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-gray-900"
            >
              Mark as sent
            </button>
          </div>
          <p className="mt-2 font-mono text-[10px] text-gray-400">
            Tracked link: utm_source=outreach · utm_medium=
            {channel === "instagram" ? "instagram_dm" : channel} ·
            utm_campaign={lead.icp ?? "unclassified"} · utm_content={lead.id}
          </p>
        </Section>

        {/* Log response */}
        <Section title="Log response">
          <textarea
            value={responseText}
            onChange={(e) => setResponseText(e.target.value)}
            rows={3}
            placeholder="Response summary (what they said)"
            className="w-full rounded-md border border-gray-300 p-2 text-sm"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={outcome}
              onChange={(e) => setOutcome(e.target.value as ResponseOutcome)}
              className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            >
              <option value="positive">Positive / interested</option>
              <option value="neutral">Neutral / question</option>
              <option value="not_interested">Not interested</option>
              <option value="not_now">Not now / later</option>
              <option value="no_response">No response</option>
            </select>
            {outcome === "not_interested" && (
              <select
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
              >
                {REJECTION_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}
            {outcome === "not_now" && (
              <input
                type="date"
                value={notNowDate}
                onChange={(e) => setNotNowDate(e.target.value)}
                className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
              />
            )}
          </div>
          <div className="mt-2">
            <button
              onClick={logResponse}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-700"
            >
              Log response
            </button>
          </div>
        </Section>

        {/* Schedule follow-up */}
        <Section title="Schedule follow-up">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={followUpDate}
              onChange={(e) => setFollowUpDate(e.target.value)}
              className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            />
            <select
              value={followUpTemplateId}
              onChange={(e) => setFollowUpTemplateId(e.target.value)}
              className="flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            >
              <option value="">Select follow-up template…</option>
              {availableTemplates
                .filter((t) => t.id.startsWith("followup"))
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </div>
          {followUpPreview && (
            <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-2 text-xs text-gray-700">
              {followUpPreview}
            </pre>
          )}
          <div className="mt-2">
            <button
              onClick={scheduleFollowUp}
              disabled={!followUpDate}
              className="rounded-md bg-orange-600 px-3 py-1.5 text-sm text-white hover:bg-orange-700 disabled:opacity-50"
            >
              Schedule
            </button>
          </div>
        </Section>

        {/* Quick notes */}
        <Section title="Quick note">
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            rows={2}
            placeholder="Add a note…"
            className="w-full rounded-md border border-gray-300 p-2 text-sm"
          />
          <div className="mt-2">
            <button
              onClick={addNote}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            >
              Add note
            </button>
          </div>
        </Section>

        {/* History */}
        <Section title="History" last>
          {loadingHistory ? (
            <p className="text-sm text-gray-400">Loading…</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-gray-400">No events yet.</p>
          ) : (
            <ol className="relative space-y-4 border-l-2 border-gray-200 pl-4">
              {events.map((ev) => (
                <li key={ev.id} className="relative">
                  <span
                    className={`absolute -left-[22px] top-1.5 inline-block h-3 w-3 rounded-full ring-2 ring-white ${
                      EVENT_TYPE_BADGE[ev.event_type]
                        ?.split(" ")
                        .find((c) => c.startsWith("bg-")) ?? "bg-gray-300"
                    }`}
                  />
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`rounded px-2 py-0.5 font-medium ${EVENT_TYPE_BADGE[ev.event_type] ?? "bg-gray-100 text-gray-600"}`}
                    >
                      {ev.event_type}
                    </span>
                    {ev.channel && (
                      <span className="text-gray-500">{ev.channel}</span>
                    )}
                    <span className="text-gray-400">
                      {formatDate(ev.created_at)}
                    </span>
                  </div>
                  {ev.message_sent && (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer text-gray-600">
                        Message sent
                      </summary>
                      <pre className="mt-1 whitespace-pre-wrap rounded bg-gray-50 p-2 font-mono text-gray-700">
                        {ev.message_sent}
                      </pre>
                    </details>
                  )}
                  {ev.response_text && (
                    <div className="mt-1 rounded bg-emerald-50 p-2 text-xs text-emerald-900">
                      {ev.response_text}
                    </div>
                  )}
                  {ev.rejection_reason && (
                    <div className="mt-1 text-xs text-red-600">
                      Reason: {ev.rejection_reason}
                    </div>
                  )}
                  {ev.follow_up_date && (
                    <div className="mt-1 text-xs text-orange-600">
                      Follow-up on: {ev.follow_up_date}
                    </div>
                  )}
                  {ev.note && (
                    <div className="mt-1 rounded bg-gray-50 p-2 text-xs italic text-gray-700">
                      {ev.note}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </div>
  );
}

function Section({
  title,
  children,
  last,
}: {
  title: string;
  children: React.ReactNode;
  last?: boolean;
}) {
  return (
    <section
      className={`px-5 py-4 ${last ? "" : "border-b border-gray-200"}`}
    >
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
        {title}
      </h3>
      {children}
    </section>
  );
}
