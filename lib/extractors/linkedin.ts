import type { ExtractionResult } from './types';

// LinkedIn is well-anchored on the domain so the original regex from
// contacts.ts was already correct. It lives here for module-cohesion
// with the other extractors.
const LINKEDIN_URL_REGEX =
  /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/gi;

export function normalizeLinkedinUrl(raw: string): string {
  let u = raw.trim();
  // Force https
  u = u.replace(/^http:\/\//i, 'https://');
  // If somehow scheme-less, prepend
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  // Strip trailing slash
  if (u.endsWith('/')) u = u.slice(0, -1);
  return u;
}

export function extractLinkedinUrls(text: string): ExtractionResult[] {
  if (!text) return [];
  const out: ExtractionResult[] = [];
  const seen = new Set<string>();
  LINKEDIN_URL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINKEDIN_URL_REGEX.exec(text)) !== null) {
    const raw = m[0];
    const value = normalizeLinkedinUrl(raw);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({
      value,
      confidence: 'high',
      source: 'url_structured',
      raw_match: raw,
    });
  }
  return out;
}
