// Pure helpers for the /funnel dashboard.
// DB-free — makes them trivially unit-testable.
//
// Decision docs (also in the /funnel page):
//   * 1 lead = 1 unit per stage (COUNT DISTINCT lead_id). A lead that got
//     3 messages before replying is still a single "sent" in the funnel.
//   * Stage mapping:
//       Sent           = lead has outreach_status in ANY downstream bucket,
//                        OR has a send-type event_type in outreach_events.
//       Replied        = lead has outreach_status in {responded, call_booked,
//                        converted, rejected, not_now, follow_up},
//                        OR event_type='response_received'.
//       Positive Reply = lead has outreach_status in {responded, call_booked,
//                        converted}. Rejected + not_now are NOT counted as
//                        positive. This is a PROXY — we don't have a
//                        dedicated 'positive_response' status today.
//       Call Booked    = lead has outreach_status in {call_booked, converted}.
//       Converted      = lead has outreach_status = 'converted'.

import type { OutreachStatus, EventType } from './db';

// ---- Status / event_type sets ----
export const SENT_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'dm_sent',
  'email_sent',
  'responded',
  'call_booked',
  'converted',
  'rejected',
  'not_now',
  'follow_up',
]);

export const REPLIED_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'responded',
  'call_booked',
  'converted',
  'rejected',
  'not_now',
  'follow_up',
]);

export const POSITIVE_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'responded',
  'call_booked',
  'converted',
]);

export const CALL_BOOKED_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'call_booked',
  'converted',
]);

export const CONVERTED_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'converted',
]);

export const SEND_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'dm_sent',
  'email_sent',
  'linkedin_sent',
  'follow_up_sent',
]);

// ---- Funnel shape ----
export interface FunnelStageCounts {
  sent: number;
  replied: number;
  positive_reply: number;
  call_booked: number;
  converted: number;
}

export const EMPTY_FUNNEL: FunnelStageCounts = {
  sent: 0,
  replied: 0,
  positive_reply: 0,
  call_booked: 0,
  converted: 0,
};

export interface FunnelStage {
  key: keyof FunnelStageCounts;
  label: string;
}

export const FUNNEL_STAGES: ReadonlyArray<FunnelStage> = [
  { key: 'sent', label: 'Sent' },
  { key: 'replied', label: 'Replied' },
  { key: 'positive_reply', label: 'Positive' },
  { key: 'call_booked', label: 'Call booked' },
  { key: 'converted', label: 'Converted' },
];

// ---- Pure computation helpers (fed by lib/db.ts queries OR by tests) ----

// Given a list of leads + optional event signal, compute the 5 counts.
// `leadsHadSendEvent` is a set of lead ids that have at least one send-type
// event in outreach_events (used to count Sent when the lead status alone
// doesn't tell us). Leave empty in early days where outreach_events is empty.
export interface LeadForFunnel {
  id: number;
  outreach_status: OutreachStatus;
}

// Terminal "out of the pipeline" statuses — we count them in Sent (if they
// were ever contacted) to keep the denominator honest, but drop them from
// Replied/Positive/Call/Converted. 'converted' is NOT terminal here — it's
// the ideal outcome and belongs in every downstream stage.
const TERMINAL_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'dead',
  'inactive',
]);

export function computeFunnelFromLeads(
  leads: readonly LeadForFunnel[],
  leadsHadSendEvent: ReadonlySet<number> = new Set(),
  leadsHadResponseEvent: ReadonlySet<number> = new Set(),
): FunnelStageCounts {
  let sent = 0;
  let replied = 0;
  let positive = 0;
  let call = 0;
  let converted = 0;
  for (const l of leads) {
    const hasSendEvent = leadsHadSendEvent.has(l.id);
    const hasResponseEvent = leadsHadResponseEvent.has(l.id);
    // Sent includes dead/inactive leads that were reached before expiring —
    // keeps the funnel denominator honest (no over-estimation by pretending
    // we never contacted them).
    if (SENT_STATUSES.has(l.outreach_status) || hasSendEvent) sent++;
    // Replied/Positive/Call/Converted: drop the terminal buckets. Their
    // current status tells us the final outcome was negative; they don't
    // belong in downstream counts.
    if (TERMINAL_STATUSES.has(l.outreach_status)) continue;
    if (REPLIED_STATUSES.has(l.outreach_status) || hasResponseEvent) replied++;
    if (POSITIVE_STATUSES.has(l.outreach_status)) positive++;
    if (CALL_BOOKED_STATUSES.has(l.outreach_status)) call++;
    if (CONVERTED_STATUSES.has(l.outreach_status)) converted++;
  }
  return {
    sent,
    replied,
    positive_reply: positive,
    call_booked: call,
    converted,
  };
}

// Percentage of the previous stage — the step conversion the UI renders
// under each pillar of the tunnel. Returns null if the previous stage is 0
// (so the UI can print "—" instead of "NaN%").
export function stepConversion(
  stageCount: number,
  previousStageCount: number,
): number | null {
  if (previousStageCount <= 0) return null;
  return stageCount / previousStageCount;
}

// Overall conversion = converted / sent. null if sent=0.
export function overallConversion(c: FunnelStageCounts): number | null {
  if (c.sent <= 0) return null;
  return c.converted / c.sent;
}

// Format a 0..1 ratio as a percent string ("23%") or an em-dash for null.
export function formatPct(ratio: number | null, digits: number = 0): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

// ---- Period selector ----
export type FunnelPeriod = '7d' | '30d' | '90d' | 'all';

export function periodToIsoSince(period: FunnelPeriod): string | null {
  if (period === 'all') return null;
  const days = period === '7d' ? 7 : period === '30d' ? 30 : 90;
  return new Date(Date.now() - days * 86400 * 1000).toISOString();
}
