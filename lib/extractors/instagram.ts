import { RESERVED_IG_PATHS } from './shared/reserved-paths';
import { isSuspiciousHandle } from './shared/suspicious-handles';
import type { ExtractionResult } from './types';

// Hardened version of the URL regex.
// - Scheme is optional so bare "instagram.com/handle" mentions are caught.
// - Negative look-behind (?<![@\w-]) blocks matches like "@instagram.com"
//   inside an email address or "myinstagram.com" inside a longer word.
// - Trailing look-ahead (?![a-zA-Z0-9_.]) ensures the captured handle ends
//   at a non-handle character (slash, query, whitespace, EOS) without
//   listing them all explicitly.
const IG_URL_REGEX =
  /(?<![@\w-])(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]+)(?![a-zA-Z0-9_.])/gi;

// Hardened version of the text-mention regex.
// - Negative look-behind (?<![@\w-]) and look-ahead (?![\w-]) ensure the
//   keyword is a standalone token, not part of "instagram-clone" or
//   "@instagram" inside an email.
// - Alternance is ordered longest-first so the engine consumes the full
//   "instagram" before falling back to "insta" or "ig" — prevents
//   capturing "gram" as a handle.
// - Separator is REQUIRED. Colon allows tight spacing; hyphen / em-dash
//   require whitespace on both sides so that "instagram-handle" (a single
//   compound word) is rejected while "Instagram - handle" passes.
// - Trailing (?=\b|$) anchors the captured handle to a word boundary so
//   we don't pick up half of a longer token.
const IG_TEXT_REGEX =
  /(?<![@\w-])(?:instagram|insta|ig)(?![\w-])(?:\s*:\s*|\s+[\-—]\s+)@?([a-zA-Z0-9_.]{2,30})(?=\b|$)/gi;

export function normalizeHandle(raw: string): string {
  let h = raw.trim().toLowerCase();
  if (h.startsWith('@')) h = h.slice(1);
  return h;
}

export function validateHandle(raw: string): boolean {
  const h = normalizeHandle(raw);
  if (h.length < 2 || h.length > 30) return false;
  if (!/^[a-z0-9_.]+$/.test(h)) return false;
  if (h.includes('..')) return false;
  if (h.startsWith('.') || h.endsWith('.')) return false;
  if (RESERVED_IG_PATHS.has(h)) return false;
  if (isSuspiciousHandle(h)) return false;
  return true;
}

function dedupeByValue(results: ExtractionResult[]): ExtractionResult[] {
  const seen = new Set<string>();
  const out: ExtractionResult[] = [];
  for (const r of results) {
    if (seen.has(r.value)) continue;
    seen.add(r.value);
    out.push(r);
  }
  return out;
}

export function extractInstagramFromUrls(text: string): ExtractionResult[] {
  if (!text) return [];
  const out: ExtractionResult[] = [];
  IG_URL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IG_URL_REGEX.exec(text)) !== null) {
    const raw = m[1];
    if (!raw) continue;
    if (!validateHandle(raw)) continue;
    out.push({
      value: normalizeHandle(raw),
      confidence: 'high',
      source: 'url_structured',
      raw_match: m[0],
    });
  }
  return dedupeByValue(out);
}

export function extractInstagramFromText(text: string): ExtractionResult[] {
  if (!text) return [];
  const out: ExtractionResult[] = [];
  IG_TEXT_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IG_TEXT_REGEX.exec(text)) !== null) {
    const raw = m[1];
    if (!raw) continue;
    if (!validateHandle(raw)) continue;
    out.push({
      value: normalizeHandle(raw),
      confidence: 'medium',
      source: 'text_mention',
      raw_match: m[0],
    });
  }
  return dedupeByValue(out);
}

export function extractInstagram(text: string): ExtractionResult[] {
  const urls = extractInstagramFromUrls(text);
  const texts = extractInstagramFromText(text);
  // URL results come first so high-confidence matches win on dedupe.
  return dedupeByValue([...urls, ...texts]);
}
