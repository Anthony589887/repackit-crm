import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  daysSinceLastVideo,
  formatLastVideoLabel,
  getActivityStatus,
  isInactive,
} from '../activity';

// Helper: a date N days ago, ISO string.
function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86400 * 1000).toISOString();
}

// ---------- getActivityStatus ----------

test('getActivityStatus(null) -> unknown', () => {
  assert.equal(getActivityStatus(null), 'unknown');
});

test('getActivityStatus(5d ago) -> active', () => {
  assert.equal(getActivityStatus(daysAgo(5)), 'active');
});

test('getActivityStatus(29d ago) -> active (boundary)', () => {
  assert.equal(getActivityStatus(daysAgo(29)), 'active');
});

test('getActivityStatus(45d ago) -> semi_active', () => {
  assert.equal(getActivityStatus(daysAgo(45)), 'semi_active');
});

test('getActivityStatus(89d ago) -> semi_active (just under threshold)', () => {
  assert.equal(getActivityStatus(daysAgo(89)), 'semi_active');
});

test('getActivityStatus(100d ago) -> inactive', () => {
  assert.equal(getActivityStatus(daysAgo(100)), 'inactive');
});

test('getActivityStatus(365d ago) -> inactive', () => {
  assert.equal(getActivityStatus(daysAgo(365)), 'inactive');
});

test('getActivityStatus(invalid ISO) -> unknown', () => {
  assert.equal(getActivityStatus('not-a-date'), 'unknown');
});

// ---------- daysSinceLastVideo ----------

test('daysSinceLastVideo(null) -> null', () => {
  assert.equal(daysSinceLastVideo(null), null);
});

test('daysSinceLastVideo(5d ago) -> 5', () => {
  assert.equal(daysSinceLastVideo(daysAgo(5)), 5);
});

test('daysSinceLastVideo(0d ago) -> 0', () => {
  // Now, or just seconds in the past.
  const iso = new Date().toISOString();
  assert.equal(daysSinceLastVideo(iso), 0);
});

test('daysSinceLastVideo(invalid ISO) -> null', () => {
  assert.equal(daysSinceLastVideo('garbage'), null);
});

// ---------- isInactive ----------

test('isInactive(null) -> false (unknown is not inactive)', () => {
  assert.equal(isInactive(null), false);
});

test('isInactive(5d ago) -> false', () => {
  assert.equal(isInactive(daysAgo(5)), false);
});

test('isInactive(100d ago) -> true', () => {
  assert.equal(isInactive(daysAgo(100)), true);
});

test('isInactive(89d ago) -> false (just under threshold)', () => {
  assert.equal(isInactive(daysAgo(89)), false);
});

// ---------- formatLastVideoLabel (UI helper) ----------

test('formatLastVideoLabel(null) -> Unknown', () => {
  assert.equal(formatLastVideoLabel(null), 'Unknown');
});

test('formatLastVideoLabel(today) -> Today', () => {
  assert.equal(formatLastVideoLabel(new Date().toISOString()), 'Today');
});

test('formatLastVideoLabel(5d ago) -> "5d"', () => {
  assert.equal(formatLastVideoLabel(daysAgo(5)), '5d');
});

test('formatLastVideoLabel(45d ago) -> "6w"', () => {
  assert.equal(formatLastVideoLabel(daysAgo(45)), '6w');
});

test('formatLastVideoLabel(120d ago) -> "4mo"', () => {
  assert.equal(formatLastVideoLabel(daysAgo(120)), '4mo');
});

test('formatLastVideoLabel(800d ago) -> "2y+"', () => {
  assert.equal(formatLastVideoLabel(daysAgo(800)), '2y+');
});
