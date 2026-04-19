import { isJunkEmail } from './shared/junk-emails';
import type { ExtractionResult } from './types';

// \b at both ends prevents capturing inside malformed URLs like
// "https://x.com/path?email=foo@bar.com/extra". TLD capped at 24 chars,
// which covers every real-world TLD.
const EMAIL_REGEX =
  /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,24}\b/gi;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateEmail(raw: string): boolean {
  const e = normalizeEmail(raw);
  if (!e) return false;
  // Re-test with anchors so we validate the whole string, not a substring.
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,24}$/.test(e)) return false;
  const atIdx = e.indexOf('@');
  const local = e.slice(0, atIdx);
  const domain = e.slice(atIdx + 1);
  if (local.includes('..')) return false;
  if (domain.includes('..')) return false;
  if (local.startsWith('.') || local.endsWith('.')) return false;
  if (domain.startsWith('.') || domain.endsWith('.')) return false;
  if (isJunkEmail(e)) return false;
  return true;
}

export function extractEmails(text: string): ExtractionResult[] {
  if (!text) return [];
  const out: ExtractionResult[] = [];
  const seen = new Set<string>();
  EMAIL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMAIL_REGEX.exec(text)) !== null) {
    const raw = m[0];
    if (!validateEmail(raw)) continue;
    const normalized = normalizeEmail(raw);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({
      value: normalized,
      confidence: 'high',
      source: 'text_mention',
      raw_match: raw,
    });
  }
  return out;
}
