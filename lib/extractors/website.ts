import { isJunkDomain } from './shared/junk-domains';
import type { ExtractionResult } from './types';

// Requires either a scheme (http/https) or a "www." prefix. This is the
// key guard that prevents "Mr.Smith", "i.e.", "U.S.A" and other
// dotted-but-not-URL strings from being mistaken for websites.
const WEBSITE_URL_REGEX =
  /\b(?:https?:\/\/|www\.)[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s"<>]*)?/gi;

export const KNOWN_TLDS: ReadonlySet<string> = new Set<string>([
  'com',
  'net',
  'org',
  'io',
  'co',
  'me',
  'app',
  'dev',
  'ai',
  'so',
  'xyz',
  'tech',
  'site',
  'online',
  'store',
  'shop',
  'live',
  'studio',
  'agency',
  'design',
  'art',
  'media',
  'tv',
  'video',
  'music',
  'photo',
  'blog',
  'club',
  'guide',
  'academy',
  'school',
  'training',
  'courses',
  // Business and services TLDs
  'email',
  'coach',
  'health',
  'studios',
  'consulting',
  'expert',
  'guru',
  'life',
  'world',
  'fitness',
  'education',
  'business',
  'enterprises',
  'services',
  'solutions',
  'digital',
  'software',
  'systems',
  'network',
  'group',
  'company',
  'ventures',
  'capital',
  'finance',
  'marketing',
  'works',
  // Country codes
  'fr',
  'de',
  'uk',
  'us',
  'ca',
  'au',
  'es',
  'it',
  'nl',
  'be',
  'ch',
  'at',
  'pl',
  'pt',
  'ie',
  'se',
  'no',
  'dk',
  'fi',
  'jp',
  'kr',
  'cn',
  'in',
  'br',
  'mx',
  'ar',
  'cl',
  'ru',
  'tr',
  'gr',
  'cz',
  // Additional country codes (international creators)
  'kz',
  'za',
  'id',
  'ph',
  'vn',
  'th',
  'sg',
  'hk',
  'tw',
  'my',
  'nz',
  'ae',
  'sa',
  'il',
  'ua',
  'ro',
  'hu',
  'bg',
  'hr',
  'si',
  'sk',
  'lt',
  'lv',
  'ee',
  'is',
  // Common compound TLDs
  'co.uk',
  'com.au',
  'co.jp',
  'com.br',
]);

const COMPOUND_TLDS: ReadonlySet<string> = new Set<string>([
  'co.uk',
  'com.au',
  'co.jp',
  'com.br',
]);

export function extractDomain(url: string): string {
  let u = url.trim();
  u = u.replace(/^https?:\/\//i, '');
  u = u.replace(/^www\./i, '');
  const slashIdx = u.indexOf('/');
  if (slashIdx !== -1) u = u.slice(0, slashIdx);
  const queryIdx = u.indexOf('?');
  if (queryIdx !== -1) u = u.slice(0, queryIdx);
  return u.toLowerCase();
}

export function getTLD(domain: string): string {
  const parts = domain.toLowerCase().split('.').filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length >= 2) {
    const lastTwo = parts.slice(-2).join('.');
    if (COMPOUND_TLDS.has(lastTwo)) return lastTwo;
  }
  return parts[parts.length - 1] ?? '';
}

export function validateWebsite(raw: string): boolean {
  if (!raw) return false;
  // Re-test the full string with the global flag turned off via a fresh regex.
  const single = /^(?:https?:\/\/|www\.)[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s"<>]*)?$/i;
  if (!single.test(raw.trim())) return false;
  const domain = extractDomain(raw);
  if (!domain) return false;
  if (isJunkDomain(domain)) return false;
  const tld = getTLD(domain);
  if (!KNOWN_TLDS.has(tld)) return false;
  return true;
}

export function normalizeWebsite(raw: string): string {
  let u = raw.trim();
  u = u.replace(/^https?:\/\//i, '');
  u = u.replace(/^www\./i, '');
  const slashIdx = u.indexOf('/');
  let host = slashIdx === -1 ? u : u.slice(0, slashIdx);
  let path = slashIdx === -1 ? '' : u.slice(slashIdx);
  host = host.toLowerCase();
  if (path === '/') path = '';
  let result = `https://${host}${path}`;
  if (result.length > `https://${host}`.length && result.endsWith('/')) {
    result = result.slice(0, -1);
  }
  return result;
}

export function extractWebsites(text: string): ExtractionResult[] {
  if (!text) return [];
  const out: ExtractionResult[] = [];
  const seenDomains = new Set<string>();
  WEBSITE_URL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WEBSITE_URL_REGEX.exec(text)) !== null) {
    const raw = m[0];
    if (!validateWebsite(raw)) continue;
    const domain = extractDomain(raw);
    if (seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    out.push({
      value: normalizeWebsite(raw),
      confidence: 'high',
      source: 'url_structured',
      raw_match: raw,
    });
  }
  return out;
}
