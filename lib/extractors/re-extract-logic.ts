// Pure classification helpers used by scripts/re-extract.ts.
// Kept separate (and free of any DB / IO concerns) so they can be unit
// tested without spinning up a Turso client.
import {
  extractInstagram,
  validateHandle,
} from './instagram';
import { validateEmail } from './email';
import {
  normalizeWebsite,
  validateWebsite,
} from './website';

export type ChangeConfidence = 'auto' | 'probable' | 'ambigu';

export type ChangeField = 'instagram_handle' | 'website_url' | 'email';

export interface ClassifiedChange {
  field: ChangeField;
  oldValue: string | null;
  newValue: string | null;
  reason: string;
  confidence: ChangeConfidence;
  // True when oldValue equals newValue (no DB write needed).
  unchanged: boolean;
}

// -------------------- Instagram --------------------

export function classifyHandleChange(
  oldHandle: string | null,
  description: string | null,
): ClassifiedChange {
  const old = oldHandle ?? null;
  const desc = description ?? '';
  const isOldValid = old !== null && validateHandle(old);
  const newResults = extractInstagram(desc);
  const bestNew = newResults.length > 0 ? newResults[0]!.value : null;

  // CASE 5 first: equal values, fast path
  if (isOldValid && bestNew !== null && bestNew === old) {
    return {
      field: 'instagram_handle',
      oldValue: old,
      newValue: bestNew,
      reason: 'unchanged',
      confidence: 'auto',
      unchanged: true,
    };
  }

  // CASE 1: old invalid, new found
  if (!isOldValid && bestNew !== null) {
    return {
      field: 'instagram_handle',
      oldValue: old,
      newValue: bestNew,
      reason: 'old_invalid_new_found',
      confidence: 'auto',
      unchanged: false,
    };
  }

  // CASE 2: old invalid, no replacement
  if (!isOldValid && bestNew === null) {
    return {
      field: 'instagram_handle',
      oldValue: old,
      newValue: null,
      reason: 'old_invalid_no_replacement',
      confidence: 'auto',
      unchanged: false,
    };
  }

  // CASE 3: old valid, new disagrees
  if (isOldValid && bestNew !== null && bestNew !== old) {
    return {
      field: 'instagram_handle',
      oldValue: old,
      newValue: bestNew,
      reason: 'old_valid_but_new_extractor_disagrees',
      confidence: 'probable',
      unchanged: false,
    };
  }

  // CASE 4: old valid, no extractor result (ambiguous — could be a true
  // handle whose mention sits beyond char 500 of the original description).
  return {
    field: 'instagram_handle',
    oldValue: old,
    newValue: old, // we keep the existing value
    reason: 'old_valid_no_replacement_in_preview',
    confidence: 'ambigu',
    unchanged: true,
  };
}

// -------------------- Website --------------------

function parseLinks(allLinksJson: string | null): string[] {
  if (!allLinksJson) return [];
  try {
    const parsed = JSON.parse(allLinksJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

function pickFirstValidLink(links: string[]): string | null {
  for (const raw of links) {
    if (validateWebsite(raw)) return normalizeWebsite(raw);
  }
  return null;
}

export function classifyWebsiteChange(
  oldUrl: string | null,
  allLinksJson: string | null,
): ClassifiedChange {
  const old = oldUrl ?? null;
  const isOldValid = old !== null && validateWebsite(old);

  if (isOldValid) {
    return {
      field: 'website_url',
      oldValue: old,
      newValue: old,
      reason: 'unchanged',
      confidence: 'auto',
      unchanged: true,
    };
  }

  // Old invalid (or null) — try to find a replacement in stored all_links.
  const links = parseLinks(allLinksJson);
  const bestNew = pickFirstValidLink(links);

  if (bestNew !== null) {
    return {
      field: 'website_url',
      oldValue: old,
      newValue: bestNew,
      reason: 'old_invalid_new_from_links',
      confidence: 'auto',
      unchanged: false,
    };
  }

  return {
    field: 'website_url',
    oldValue: old,
    newValue: null,
    reason: 'old_invalid_no_replacement',
    confidence: 'auto',
    unchanged: false,
  };
}

// -------------------- Email --------------------

export function classifyEmailChange(
  oldEmail: string | null,
): ClassifiedChange {
  const old = oldEmail ?? null;
  const isOldValid = old !== null && validateEmail(old);

  if (isOldValid) {
    return {
      field: 'email',
      oldValue: old,
      newValue: old,
      reason: 'unchanged',
      confidence: 'auto',
      unchanged: true,
    };
  }

  return {
    field: 'email',
    oldValue: old,
    newValue: null,
    reason: 'old_invalid_email',
    confidence: 'auto',
    unchanged: false,
  };
}
