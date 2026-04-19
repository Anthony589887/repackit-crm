// Activity signal helpers for YouTube channel leads.
//
// A lead is "inactive" if the most recent video on the channel is older than
// INACTIVITY_THRESHOLD_DAYS. We don't filter on view count — a creator who
// paused for 90 days is a poor outreach target regardless of past reach.
//
// The threshold is deliberately strict (90 days) — Chantier 2.6 spec.

export const INACTIVITY_THRESHOLD_DAYS = 90;
export const SEMI_ACTIVE_THRESHOLD_DAYS = 30;

export type ActivityStatus = 'active' | 'semi_active' | 'inactive' | 'unknown';

// Pure: compute status from a stored ISO date. `null` / missing date ==
// 'unknown' (never fetched), NOT 'inactive' — we don't want to penalize a
// lead that simply hasn't been checked yet.
export function getActivityStatus(
  lastVideoPublishedAt: string | null,
): ActivityStatus {
  if (!lastVideoPublishedAt) return 'unknown';
  const days = daysSinceLastVideo(lastVideoPublishedAt);
  if (days === null) return 'unknown';
  if (days < SEMI_ACTIVE_THRESHOLD_DAYS) return 'active';
  if (days < INACTIVITY_THRESHOLD_DAYS) return 'semi_active';
  return 'inactive';
}

export function daysSinceLastVideo(
  lastVideoPublishedAt: string | null,
): number | null {
  if (!lastVideoPublishedAt) return null;
  const ms = new Date(lastVideoPublishedAt).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
}

// Strict inactive check — 'unknown' is NOT inactive (see getActivityStatus).
export function isInactive(lastVideoPublishedAt: string | null): boolean {
  return getActivityStatus(lastVideoPublishedAt) === 'inactive';
}

// Short, human label used by UI badges.
// "Today" / "3d" / "12w" / "4mo" / "2y+"
export function formatLastVideoLabel(
  lastVideoPublishedAt: string | null,
): string {
  const d = daysSinceLastVideo(lastVideoPublishedAt);
  if (d === null) return 'Unknown';
  if (d < 1) return 'Today';
  if (d < 14) return `${d}d`;
  if (d < 60) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  const years = Math.floor(d / 365);
  return years >= 2 ? `${years}y+` : `${years}y`;
}
