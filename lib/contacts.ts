// Thin compatibility facade over lib/extractors/. Preserves the public
// signatures used by the rest of the codebase (lib/youtube.ts,
// lib/enrichment.ts) while delegating all parsing to the hardened
// extractor modules.
import { extractEmails as extractEmailsRaw } from './extractors/email';
import { extractInstagram as extractInstagramRaw } from './extractors/instagram';
import { extractLinkedinUrls } from './extractors/linkedin';

export function extractEmails(text: string): string[] {
  return extractEmailsRaw(text).map((r) => r.value);
}

export interface InstagramExtraction {
  handle: string;
  url: string;
}

export function extractInstagram(text: string): InstagramExtraction | null {
  const results = extractInstagramRaw(text);
  if (results.length === 0) return null;
  // Results are already sorted URL-first (high confidence) by the
  // extractor module, so [0] is always the best candidate.
  const best = results[0];
  return {
    handle: best.value,
    url: `https://instagram.com/${best.value}`,
  };
}

export function extractLinkedin(text: string): string | null {
  const results = extractLinkedinUrls(text);
  return results[0]?.value ?? null;
}

export interface ExtractedContacts {
  emails: string[];
  instagram: InstagramExtraction | null;
  linkedin: string | null;
}

export function extractAllContacts(text: string): ExtractedContacts {
  return {
    emails: extractEmails(text),
    instagram: extractInstagram(text),
    linkedin: extractLinkedin(text),
  };
}
