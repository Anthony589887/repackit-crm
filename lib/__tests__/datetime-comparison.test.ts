// Regression tests for the SQLite/Turso datetime comparison footgun we hit
// during Chantier 2.6.1 demi-batch 1.
//
// Context (see scripts/diagnostics/SQL-CONVENTIONS.md):
//   We stored `scraped_at` as an ISO-8601 string with 'T' separator ending
//   in 'Z' (e.g. `2026-04-19T18:18:34.258Z`). SQLite's `datetime('now', ...)`
//   returns the same calendar date but with a space separator and no 'Z'
//   (e.g. `2026-04-19 18:52:50`). A naive `col >= datetime(...)` is then a
//   plain TEXT comparison — and since 'T' (0x54) > ' ' (0x20), any ISO
//   timestamp on the same day passes the filter.
//
// These tests pin the behaviour so the bug is obvious the next time someone
// writes `WHERE col >= datetime(...)` and expects it to just work.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

// ---------- 1. Reproduce the bug in pure JS ----------
// SQLite's TEXT comparison follows the same rules as JS string comparison
// (code-point lexicographic), so we can demonstrate the failure mode here
// without spinning up a DB.

test("string-compare bug: ISO 'T' > datetime(...) ' ' for same day", () => {
  const iso = '2026-04-19T18:18:34.258Z'; // what we store
  const nowMinus30 = '2026-04-19 18:52:50'; // what datetime('now','-30 min') returns

  // The "naive" comparison. The ISO row is 34 minutes OLDER than the cutoff,
  // so it should be excluded — but it isn't.
  assert.ok(
    iso >= nowMinus30,
    `expected string-compare to wrongly return true, got ${iso} >= ${nowMinus30}`,
  );
});

test("the corrupting character is 'T' (0x54) vs ' ' (0x20) at index 10", () => {
  const iso = '2026-04-19T18:18:34.258Z';
  const dt = '2026-04-19 18:52:50';
  // Same through the date portion.
  assert.equal(iso.slice(0, 10), dt.slice(0, 10), 'date portion matches');
  // Then the separator diverges — and 'T' > ' '.
  assert.equal(iso.charCodeAt(10), 0x54);
  assert.equal(dt.charCodeAt(10), 0x20);
  assert.ok(iso.charCodeAt(10) > dt.charCodeAt(10));
});

// ---------- 2. The fix (julianday) behaviour, simulated ----------
// julianday() converts a TEXT into a REAL (days since Julian epoch). SQLite
// accepts both the 'T'- and ' '-separated formats. We can't call SQLite's
// implementation from JS, but we can mirror its semantics using Date.parse
// — both formats parse to valid Date instances, so the numeric comparison
// reliably matches wall-clock ordering.

function julianday(input: string): number {
  // Approximation — all we need is "same numeric scale so we can compare".
  //
  // Careful: `Date.parse('2026-04-19 18:52:50')` is interpreted as LOCAL
  // time by V8 (the space variant is not strict ISO-8601). SQLite's
  // julianday() treats every naive "YYYY-MM-DD HH:MM:SS" as UTC. We normalize
  // before parsing so both inputs land on the same clock.
  let s = input;
  if (s.length > 10 && s.charAt(10) === ' ') s = s.slice(0, 10) + 'T' + s.slice(11);
  if (!/Z|[+-]\d{2}:?\d{2}$/.test(s)) s = s + 'Z';
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return NaN;
  // JULIAN_EPOCH_MS = epoch at 4713-01-01 noon UTC. Only the relative delta
  // matters here, so we return ms-since-epoch divided by one day. That gives
  // us a REAL ordered identically to SQLite's julianday().
  return ms / 86400000;
}

test('julianday-equivalent: naive compare says yes, julian says no', () => {
  const rowIso = '2026-04-19T18:18:34.258Z';
  const cutoffDt = '2026-04-19 18:52:50'; // cutoff is 34 min AFTER the row
  // Naive: true (bug)
  assert.ok(rowIso >= cutoffDt);
  // Fixed: false — julian reflects the real time ordering
  assert.ok(julianday(rowIso) < julianday(cutoffDt));
});

test('julianday-equivalent: a row AFTER the cutoff passes', () => {
  const rowIso = '2026-04-19T19:00:00.000Z';
  const cutoffDt = '2026-04-19 18:52:50';
  assert.ok(julianday(rowIso) >= julianday(cutoffDt));
});

test('julianday-equivalent: cross-day row comparison (yesterday excluded)', () => {
  const rowIso = '2026-04-18T23:00:00.000Z';
  const cutoffDt = '2026-04-19 00:00:00';
  assert.ok(julianday(rowIso) < julianday(cutoffDt));
});

// ---------- 3. Convention audit — document the canonical pattern ----------

test('SQL convention: WHERE comparisons must wrap both sides in julianday()', () => {
  // Purely documentary — string inspection of the pattern we now require.
  const goodPattern =
    /julianday\([a-z_]+\)\s*(?:>=|<=|<|>)\s*julianday\(/;
  const good = `julianday(scraped_at) >= julianday(datetime('now','-30 minutes'))`;
  const bad = `scraped_at >= datetime('now','-30 minutes')`;
  assert.ok(goodPattern.test(good));
  assert.ok(!goodPattern.test(bad));
});

// ---------- 4. HTML5 date input edge-case still works ----------
// OutreachPanel's follow-up date input produces 'YYYY-MM-DD' (10 chars).
// Comparing against an ISO now-string: `'2026-04-19' < '2026-04-19T19:00:00Z'`
// because the shorter string wins in lexical order when its contents are a
// prefix. The `getFollowUps()` query now uses julianday() anyway, but we
// pin the raw JS behavior so future refactors know what to expect.

test('date-only string is lexicographically less than its ISO datetime', () => {
  const dateOnly = '2026-04-19';
  const iso = '2026-04-19T19:00:00.000Z';
  assert.ok(dateOnly < iso);
  // Which means "due today" correctly matches <= now-iso in both naive
  // and julianday comparisons.
  assert.ok(julianday(dateOnly) <= julianday(iso));
});
