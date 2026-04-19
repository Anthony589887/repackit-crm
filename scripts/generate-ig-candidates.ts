// Generate IG handle candidates for the FR ICP1 actifs without an IG yet.
// Pure read-only — no network, no DB write. Produces data/ig-candidates-fr.json
// consumed by scripts/apify-retry-fr.ts.
//
// Strategy: for each lead, emit up to MAX_PER_LEAD lowercase+deburr variants
// derived from channel_name (+ niche-hint suffix when relevant).
//
// Usage: tsx scripts/generate-ig-candidates.ts
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

function loadEnv(): void {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [k, ...v] = t.split('=');
    if (k && v.length) process.env[k.trim()] = v.join('=').trim();
  }
}
function makeClient(): Client {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error('TURSO_DATABASE_URL is not set');
  return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
}

const MAX_PER_LEAD = 5;

// NFD decomposition strips accents; then we keep only letters/digits/spaces.
export function normalize(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// A short niche "hint" that gets appended to a base handle as a 5th candidate.
// Picked manually per niche — the most likely brand-suffix a FR creator uses.
const NICHE_HINT: Record<string, string> = {
  immobilier: 'immo',
  finance: 'bourse',
  ecommerce: 'ecom',
  coaching: 'coach',
  formation: 'formation',
  freelance: 'freelance',
  saas: 'tech',
  marketing: 'marketing',
  'sante-bien-etre': 'coach',
  consulting: 'consulting',
};

// Words we strip when they're the FIRST token of a channel_name and look like
// a filler prefix. Keeps "Le freelance" from producing "le.freelance" as top.
const FILLER_PREFIX = new Set(['le', 'la', 'les', 'un', 'une', 'mon', 'ma']);

// Suffixes we strip when they look like noise appended to the actual name.
const FILLER_SUFFIX = new Set([
  'coaching',
  'business',
  'officiel',
  'official',
  'tv',
  'channel',
]);

function generateCandidates(
  channelName: string,
  niche: string,
): string[] {
  const norm = normalize(channelName);
  if (!norm) return [];
  let words = norm.split(' ').filter(Boolean);

  // Trim obvious filler words at the edges.
  while (words.length > 1 && FILLER_PREFIX.has(words[0])) words = words.slice(1);
  while (
    words.length > 1 &&
    FILLER_SUFFIX.has(words[words.length - 1])
  )
    words = words.slice(0, -1);

  if (words.length === 0) return [];

  const out = new Set<string>();

  // 1. Full concat: "jeremy negrier" -> "jeremynegrier"
  out.add(words.join(''));

  // 2. Dot join: "jeremy.negrier"
  if (words.length > 1) out.add(words.join('.'));

  // 3. Underscore join: "jeremy_negrier"
  if (words.length > 1) out.add(words.join('_'));

  // 4. First + last concat when 3+ words (drops middle initials): "jeremynegrier"
  if (words.length >= 3) {
    out.add(words[0] + words[words.length - 1]);
    out.add(words[0] + '.' + words[words.length - 1]);
  }

  // 5. Niche-hint suffix on the main base: "jeremynegrier_immo"
  const hint = NICHE_HINT[niche];
  if (hint) {
    const base = words.join('');
    out.add(`${base}_${hint}`);
  }

  // 6. Single first-name fallback when channel_name looks like a real person
  //    (2-3 short words, first word <=10 chars).
  if (words.length <= 3 && words[0].length >= 3 && words[0].length <= 12) {
    out.add(words[0]);
  }

  // IG usernames: only lowercase letters/digits/_/. — our tokens already clean.
  // Truncate any candidate > 30 chars (IG's hard limit).
  return [...out]
    .map((c) => c.slice(0, 30))
    .filter((c) => c.length >= 3 && c.length <= 30)
    .slice(0, MAX_PER_LEAD);
}

interface CandidateEntry {
  lead_id: number;
  channel_name: string;
  niche: string;
  sub_niche: string | null;
  subscribers: number;
  candidates: string[];
}

async function main() {
  loadEnv();
  const db = makeClient();
  const res = await db.execute(
    `SELECT id, channel_name, subscribers, niche, sub_niche
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (instagram_handle IS NULL OR instagram_handle = '')
      ORDER BY subscribers DESC`,
  );
  const entries: CandidateEntry[] = res.rows.map((r) => {
    const name = String(r.channel_name);
    const niche = String(r.niche);
    return {
      lead_id: Number(r.id),
      channel_name: name,
      niche,
      sub_niche: r.sub_niche === null ? null : String(r.sub_niche),
      subscribers: Number(r.subscribers ?? 0),
      candidates: generateCandidates(name, niche),
    };
  });

  console.log(`Scope: ${entries.length} FR ICP1 actifs sans IG`);
  console.log('');
  console.log('First 10 leads + generated candidates:');
  for (const e of entries.slice(0, 10)) {
    console.log(
      `  #${String(e.lead_id).padEnd(5)} ${e.channel_name.padEnd(42)} subs=${e.subscribers}`,
    );
    console.log(`     candidates: [${e.candidates.join(', ')}]`);
  }

  const uniqueHandles = new Set<string>();
  for (const e of entries) for (const c of e.candidates) uniqueHandles.add(c);

  console.log('');
  console.log(`Total candidates       : ${entries.reduce((s, e) => s + e.candidates.length, 0)}`);
  console.log(`Unique after dedup     : ${uniqueHandles.size}`);

  // Write the JSON file
  const outDir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'ig-candidates-fr.json');
  fs.writeFileSync(outFile, JSON.stringify(entries, null, 2), 'utf8');
  console.log(`\nWrote ${outFile}`);
}

void main();
