import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  computeFunnelFromLeads,
  stepConversion,
  overallConversion,
  formatPct,
  periodToIsoSince,
  FUNNEL_STAGES,
  type LeadForFunnel,
} from '../funnel';

// ---------- Stage mapping ----------

test('computeFunnelFromLeads: empty input gives all zeros', () => {
  const c = computeFunnelFromLeads([]);
  assert.equal(c.sent, 0);
  assert.equal(c.replied, 0);
  assert.equal(c.positive_reply, 0);
  assert.equal(c.call_booked, 0);
  assert.equal(c.converted, 0);
});

test('computeFunnelFromLeads: three sends via status, two replied, one positive, one converted', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'dm_sent' },
    { id: 2, outreach_status: 'responded' },
    { id: 3, outreach_status: 'converted' },
  ];
  const c = computeFunnelFromLeads(leads);
  assert.equal(c.sent, 3); // all 3 have a downstream status
  assert.equal(c.replied, 2); // lead 2 + lead 3
  assert.equal(c.positive_reply, 2); // responded + converted
  assert.equal(c.call_booked, 1); // converted implies call booked
  assert.equal(c.converted, 1); // just lead 3
});

test('computeFunnelFromLeads: status=new but a send event exists -> counted as sent', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'new' },
    { id: 2, outreach_status: 'new' },
  ];
  const sendEventLeadIds = new Set<number>([1]);
  const c = computeFunnelFromLeads(leads, sendEventLeadIds);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 0);
});

test('computeFunnelFromLeads: a lead with status=new but a response event -> replied counted', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'new' },
  ];
  const sendIds = new Set<number>([1]);
  const replyIds = new Set<number>([1]);
  const c = computeFunnelFromLeads(leads, sendIds, replyIds);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 1);
  // But positive_reply relies on STATUS, not events — so lead stays out.
  assert.equal(c.positive_reply, 0);
});

test('computeFunnelFromLeads: rejected / not_now are Replied but NOT Positive', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'rejected' },
    { id: 2, outreach_status: 'not_now' },
    { id: 3, outreach_status: 'follow_up' },
  ];
  const c = computeFunnelFromLeads(leads);
  assert.equal(c.sent, 3);
  assert.equal(c.replied, 3);
  assert.equal(c.positive_reply, 0);
  assert.equal(c.call_booked, 0);
  assert.equal(c.converted, 0);
});

test('computeFunnelFromLeads: statuses before send (new / qualified / to_contact) are NOT counted', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'new' },
    { id: 2, outreach_status: 'qualified' },
    { id: 3, outreach_status: 'to_contact' },
    { id: 4, outreach_status: 'dm_sent' },
  ];
  const c = computeFunnelFromLeads(leads);
  assert.equal(c.sent, 1); // only lead 4
});

// Chantier Funnel v2: dead/inactive leads count in Sent (via event),
// but are dropped from Replied/Positive/Call/Converted even if their
// status "would" have matched before they went terminal.
test('computeFunnelFromLeads: 2 dead-after-sent + 1 converted -> Sent=3, Replied=1, Converted=1', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'dead' },
    { id: 2, outreach_status: 'dead' },
    { id: 3, outreach_status: 'converted' },
  ];
  const sendIds = new Set<number>([1, 2, 3]);
  const c = computeFunnelFromLeads(leads, sendIds);
  // All three were sent (dead via event bonus, converted via status).
  assert.equal(c.sent, 3);
  // Dead leads don't count in downstream stages — even though status=dead
  // they are dropped from Replied. Only the converted lead contributes.
  assert.equal(c.replied, 1);
  assert.equal(c.positive_reply, 1);
  assert.equal(c.call_booked, 1);
  assert.equal(c.converted, 1);
});

test('computeFunnelFromLeads: dead lead with a RESPONSE event is still NOT Replied', () => {
  // Edge case: a lead responded, we logged a response_received event,
  // then we marked them dead for some reason. Their current outcome is
  // terminal — they should not inflate Replied.
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'dead' },
  ];
  const sendIds = new Set<number>([1]);
  const replyIds = new Set<number>([1]);
  const c = computeFunnelFromLeads(leads, sendIds, replyIds);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 0);
  assert.equal(c.positive_reply, 0);
});

test('computeFunnelFromLeads: dead lead that was NEVER contacted -> no Sent, no anything', () => {
  // This is the "soft-deleted before outreach" case (e.g. wrong niche).
  // No event, no downstream status — nothing shows in the funnel.
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'dead' },
  ];
  const c = computeFunnelFromLeads(leads);
  assert.equal(c.sent, 0);
  assert.equal(c.replied, 0);
  assert.equal(c.converted, 0);
});

test('computeFunnelFromLeads: inactive lead follows the same rule as dead', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'inactive' },
  ];
  const sendIds = new Set<number>([1]);
  const c = computeFunnelFromLeads(leads, sendIds);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 0);
  assert.equal(c.converted, 0);
});

test('computeFunnelFromLeads: converted implies call_booked (monotone funnel)', () => {
  const leads: LeadForFunnel[] = [
    { id: 1, outreach_status: 'converted' },
  ];
  const c = computeFunnelFromLeads(leads);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 1);
  assert.equal(c.positive_reply, 1);
  assert.equal(c.call_booked, 1);
  assert.equal(c.converted, 1);
});

// ---------- stepConversion / overallConversion ----------

test('stepConversion handles the divide-by-zero case', () => {
  assert.equal(stepConversion(0, 0), null);
  assert.equal(stepConversion(5, 0), null);
});

test('stepConversion returns ratio when previous is > 0', () => {
  assert.equal(stepConversion(3, 10), 0.3);
  assert.equal(stepConversion(1, 4), 0.25);
});

test('overallConversion zero-sent -> null', () => {
  assert.equal(
    overallConversion({
      sent: 0,
      replied: 0,
      positive_reply: 0,
      call_booked: 0,
      converted: 0,
    }),
    null,
  );
});

test('overallConversion 1 converted out of 20 sent = 0.05', () => {
  assert.equal(
    overallConversion({
      sent: 20,
      replied: 5,
      positive_reply: 3,
      call_booked: 2,
      converted: 1,
    }),
    0.05,
  );
});

// ---------- formatPct ----------

test('formatPct null -> em-dash', () => {
  assert.equal(formatPct(null), '—');
});

test('formatPct 0.256 at digits=0 -> "26%"', () => {
  assert.equal(formatPct(0.256, 0), '26%');
});

test('formatPct 0.256 at digits=1 -> "25.6%"', () => {
  assert.equal(formatPct(0.256, 1), '25.6%');
});

// ---------- FUNNEL_STAGES ----------

test('FUNNEL_STAGES has exactly 5 stages in the expected order', () => {
  assert.equal(FUNNEL_STAGES.length, 5);
  assert.deepEqual(
    FUNNEL_STAGES.map((s) => s.key),
    ['sent', 'replied', 'positive_reply', 'call_booked', 'converted'],
  );
});

// ---------- periodToIsoSince ----------

test("periodToIsoSince('all') returns null", () => {
  assert.equal(periodToIsoSince('all'), null);
});

test("periodToIsoSince('7d') returns an ISO string ~7 days in the past", () => {
  const iso = periodToIsoSince('7d');
  assert.ok(iso !== null);
  const ms = new Date(iso as string).getTime();
  const diffDays = (Date.now() - ms) / 86400000;
  assert.ok(Math.abs(diffDays - 7) < 0.1, `expected ~7, got ${diffDays}`);
});

test("periodToIsoSince('30d') returns an ISO string ~30 days in the past", () => {
  const iso = periodToIsoSince('30d');
  const ms = new Date(iso as string).getTime();
  const diffDays = (Date.now() - ms) / 86400000;
  assert.ok(Math.abs(diffDays - 30) < 0.1, `expected ~30, got ${diffDays}`);
});
