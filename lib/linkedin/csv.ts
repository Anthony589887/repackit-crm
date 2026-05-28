import Papa from 'papaparse';
import { extractLinkedinUrls } from '../extractors/linkedin';

// One prospect from a Waalaxy CSV export. Only `linkedinUrl` is guaranteed
// (rows without a valid LinkedIn profile URL are dropped); the rest are
// best-effort context kept for outbound / display.
export interface WaalaxyRow {
  firstName: string | null;
  lastName: string | null;
  linkedinUrl: string;
  country: string | null;
  companyName: string | null;
  jobTitle: string | null;
}

// Waalaxy column headers vary across export versions and language (FR/EN).
// We match on a normalized header (accent-stripped, lowercased, alnum-only)
// against these aliases, first match wins — so order specific → generic.
const HEADER_ALIASES: Record<keyof WaalaxyRow, string[]> = {
  linkedinUrl: [
    'linkedinurl',
    'linkedinprofileurl',
    'profileurl',
    'profilelink',
    'lienlinkedin',
    'linkedin',
    'profile',
    'url',
  ],
  firstName: ['firstname', 'prenom', 'givenname'],
  lastName: ['lastname', 'nom', 'surname', 'familyname'],
  country: ['country', 'pays', 'location'],
  companyName: [
    'companyname',
    'company',
    'currentcompany',
    'entreprise',
    'societe',
    'organization',
    'organisation',
  ],
  jobTitle: [
    'jobtitle',
    'occupation',
    'title',
    'poste',
    'position',
    'currentposition',
  ],
};

function normalizeHeader(h: string): string {
  // NFD splits accented chars into base + combining mark; the final
  // alnum-only filter then drops the combining mark, leaving the ASCII base
  // (é → e). So "Prénom" and "prenom" normalize to the same key.
  return h
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function pick(
  row: Record<string, string>,
  fieldByNorm: Map<string, string>,
  aliases: string[],
): string | null {
  for (const alias of aliases) {
    const original = fieldByNorm.get(alias);
    if (original !== undefined) {
      const v = (row[original] ?? '').trim();
      if (v) return v;
    }
  }
  return null;
}

// Validate + normalize via the hardened extractor (forces https, strips
// trailing slash / query string). Falls back to prepending a scheme so a
// bare `linkedin.com/in/...` cell is still recovered.
function cleanLinkedinUrl(raw: string | null): string | null {
  if (!raw) return null;
  const direct = extractLinkedinUrls(raw)[0]?.value;
  if (direct) return direct;
  return extractLinkedinUrls('https://' + raw.trim())[0]?.value ?? null;
}

export function parseWaalaxyCsv(fileContent: string): WaalaxyRow[] {
  const content = stripBom(fileContent);
  const parsed = Papa.parse<Record<string, string>>(content, {
    header: true,
    skipEmptyLines: 'greedy',
  });

  const fieldByNorm = new Map<string, string>();
  for (const original of parsed.meta.fields ?? []) {
    const norm = normalizeHeader(original);
    if (norm && !fieldByNorm.has(norm)) fieldByNorm.set(norm, original);
  }

  const out: WaalaxyRow[] = [];
  for (const row of parsed.data) {
    if (!row || typeof row !== 'object') continue;
    const linkedinUrl = cleanLinkedinUrl(
      pick(row, fieldByNorm, HEADER_ALIASES.linkedinUrl),
    );
    if (!linkedinUrl) continue;
    out.push({
      firstName: pick(row, fieldByNorm, HEADER_ALIASES.firstName),
      lastName: pick(row, fieldByNorm, HEADER_ALIASES.lastName),
      linkedinUrl,
      country: pick(row, fieldByNorm, HEADER_ALIASES.country),
      companyName: pick(row, fieldByNorm, HEADER_ALIASES.companyName),
      jobTitle: pick(row, fieldByNorm, HEADER_ALIASES.jobTitle),
    });
  }
  return out;
}
