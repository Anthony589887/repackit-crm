// Retry IG lookup on FR ICP1 actifs that have no instagram_handle yet,
// via Apify's Instagram Profile Scraper in ONE bulk run.
//
// Input  : data/ig-candidates-fr.json (produced by generate-ig-candidates.ts)
// Output : stdout report + DB UPDATEs on validated matches
//
// Validation rules applied to each returned profile:
//   1. Profile exists (present in the Apify result set)
//   2. followersCount > 100                       (spec)
//   3. Bio or fullName contains at least one of:
//       - a niche-specific keyword, OR
//       - a universal business keyword, OR
//       - a normalized token from the lead's channel_name
//   4. On multiple valid candidates for one lead: pick highest followers.
//
// Backup first. No code-lib changes.
import fs from 'node:fs';
import path from 'node:path';

(function loadEnv() {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
})();

import { runBackup } from './backup-turso';
import { db } from '../lib/db';
import {
  fetchInstagramProfiles,
  isApifyConfigured,
  type ApifyInstagramProfile,
} from '../lib/apify';

// --- Candidate input shape (matches generate-ig-candidates.ts output) ---
interface CandidateEntry {
  lead_id: number;
  channel_name: string;
  niche: string;
  sub_niche: string | null;
  subscribers: number;
  candidates: string[];
}

// --- Normalization (mirrors the one in generate-ig-candidates.ts) ---
function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

// --- Niche keyword matrix for bio validation ---
// Each niche lists substrings that, if found in the lowercased bio/fullName,
// satisfy the "niche-coherent" requirement. Deliberately lax — the goal is
// to reject impostor accounts (e.g. a cooking channel handle matches a
// finance lead) while keeping legitimate variations.
const NICHE_KEYWORDS: Record<string, string[]> = {
  immobilier: [
    'immo', 'immobili', 'rentier', 'lmnp', 'locatif', 'locative',
    'investisseur', 'patrimoine', 'airbnb', 'location', 'biens',
    'real estate', 'bailleur', 'foncier',
  ],
  finance: [
    'bourse', 'crypto', 'trading', 'invest', 'finance', 'patrimoine',
    'etf', 'action', 'pea', 'trader', 'market', 'portefeuille',
    'broker', 'épargn', 'epargn',
  ],
  ecommerce: [
    'ecommerce', 'e-commerce', 'e commerce', 'shopify', 'dropshipping',
    'drop shipping', 'amazon', 'fba', 'boutique', 'vendeur', 'seller',
    'marque', 'e-com', 'print on demand', 'pod',
  ],
  coaching: [
    'coach', 'coaching', 'mentor', 'accompagn', 'business', 'entrepreneur',
    'mindset', 'développement', 'developpement', 'transform',
  ],
  formation: [
    'formation', 'formateur', 'enseign', 'cours', 'apprendre', 'academy',
    'académie', 'academie', 'training', 'tutoriel', 'tuteur', 'prof',
    'learn', 'e-learning',
  ],
  freelance: [
    'freelance', 'independant', 'indépendant', 'auto-entrepreneur',
    'auto entrepreneur', 'micro-entreprise', 'micro entreprise',
    'consultant', 'solopreneur', 'independent',
  ],
  saas: [
    'saas', 'startup', 'start-up', 'tech', 'founder', 'fondateur',
    'no-code', 'nocode', 'no code', 'ia', 'ai', 'developpeur',
    'développeur', 'dev', 'indie', 'produit', 'product',
  ],
  marketing: [
    'marketing', 'seo', 'copywrit', 'growth', 'acquisition', 'ads',
    'digital', 'smma', 'agence', 'agency',
  ],
  'sante-bien-etre': [
    'sante', 'santé', 'nutrition', 'bien-etre', 'bien-être', 'bien etre',
    'fitness', 'yoga', 'naturopath', 'therap', 'thérap', 'wellness',
    'sport', 'musculation', 'perte de poids',
  ],
  consulting: [
    'consult', 'expert', 'conseil', 'strateg', 'advisor', 'branding',
    'b2b', 'linkedin',
  ],
};

// Always-acceptable fallback — any French business creator's bio usually
// contains at least one of these tokens.
const UNIVERSAL_BIZ_KEYWORDS = [
  'entrepreneur', 'business', 'founder', 'ceo', 'créateur', 'createur',
  'formateur', 'freelance', 'coach', 'consultant',
];

interface ValidationOutcome {
  passed: boolean;
  reason: string;
  matchedKeyword?: string;
}

function validateProfile(
  profile: ApifyInstagramProfile,
  lead: CandidateEntry,
): ValidationOutcome {
  // Gate 1: followers threshold
  if (profile.followersCount <= 100) {
    return {
      passed: false,
      reason: `followers=${profile.followersCount} <= 100`,
    };
  }

  const haystack = normalize(
    `${profile.biography ?? ''} ${profile.fullName ?? ''}`,
  );
  if (!haystack.trim()) {
    return { passed: false, reason: 'empty bio/fullName' };
  }

  // Gate 2a: niche keyword
  const nicheWords = NICHE_KEYWORDS[lead.niche] ?? [];
  for (const kw of nicheWords) {
    if (haystack.includes(normalize(kw))) {
      return { passed: true, reason: 'niche-keyword', matchedKeyword: kw };
    }
  }

  // Gate 2b: universal business keyword
  for (const kw of UNIVERSAL_BIZ_KEYWORDS) {
    if (haystack.includes(normalize(kw))) {
      return { passed: true, reason: 'universal-biz-keyword', matchedKeyword: kw };
    }
  }

  // Gate 2c: channel_name token match (first-name / brand word).
  const nameTokens = normalize(lead.channel_name)
    .split(/\s+/)
    .filter((t) => t.length >= 4); // skip 1-3 char noise words
  for (const t of nameTokens) {
    if (haystack.includes(t)) {
      return { passed: true, reason: 'name-token', matchedKeyword: t };
    }
  }

  return { passed: false, reason: 'no keyword match (niche/biz/name)' };
}

async function main() {
  if (!isApifyConfigured()) {
    console.error('APIFY_API_TOKEN missing — aborting.');
    process.exit(1);
  }

  // ---- Read candidates ----
  const candidatesFile = path.join(
    process.cwd(),
    'data',
    'ig-candidates-fr.json',
  );
  if (!fs.existsSync(candidatesFile)) {
    console.error(
      `${candidatesFile} not found. Run scripts/generate-ig-candidates.ts first.`,
    );
    process.exit(1);
  }
  const entries = JSON.parse(
    fs.readFileSync(candidatesFile, 'utf8'),
  ) as CandidateEntry[];
  const allHandles = [
    ...new Set(entries.flatMap((e) => e.candidates)),
  ];
  console.log(`Loaded ${entries.length} leads / ${allHandles.length} unique candidates`);

  // ---- Backup ----
  console.log('\nBackup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);

  // ---- Apify single batch ----
  console.log(`\nCalling Apify instagram-profile-scraper on ${allHandles.length} handles...`);
  const t0 = Date.now();
  const profiles = await fetchInstagramProfiles(allHandles);
  const t1 = Date.now();
  console.log(
    `Apify returned ${profiles.size} existing profiles in ${((t1 - t0) / 1000).toFixed(1)}s`,
  );

  // ---- Per-lead resolution ----
  interface ResolutionResult {
    lead_id: number;
    channel_name: string;
    niche: string;
    chosen_handle: string | null;
    chosen_followers: number | null;
    chosen_reason: string | null;
    matched_keyword: string | null;
    rejected: Array<{ handle: string; reason: string; followers: number }>;
  }
  const resolutions: ResolutionResult[] = [];
  const falsePositives: Array<{
    lead_id: number;
    channel_name: string;
    handle: string;
    followers: number;
    bioPreview: string;
    reason: string;
  }> = [];

  for (const lead of entries) {
    const res: ResolutionResult = {
      lead_id: lead.lead_id,
      channel_name: lead.channel_name,
      niche: lead.niche,
      chosen_handle: null,
      chosen_followers: null,
      chosen_reason: null,
      matched_keyword: null,
      rejected: [],
    };
    // Pick profiles that exist among our candidates for this lead.
    const existing: Array<{
      handle: string;
      profile: ApifyInstagramProfile;
    }> = [];
    for (const c of lead.candidates) {
      const p = profiles.get(c.toLowerCase());
      if (p) existing.push({ handle: c.toLowerCase(), profile: p });
    }
    if (existing.length === 0) {
      resolutions.push(res);
      continue;
    }

    const validated: Array<{
      handle: string;
      profile: ApifyInstagramProfile;
      outcome: ValidationOutcome;
    }> = [];
    for (const { handle, profile } of existing) {
      const outcome = validateProfile(profile, lead);
      if (outcome.passed) {
        validated.push({ handle, profile, outcome });
      } else {
        res.rejected.push({
          handle,
          reason: outcome.reason,
          followers: profile.followersCount,
        });
        // Track notable false positives: profile exists + passes followers
        // threshold but fails keyword check. These are the "looks legit but
        // actually wrong account" cases we want visibility on.
        if (profile.followersCount > 500 && outcome.reason.includes('keyword')) {
          falsePositives.push({
            lead_id: lead.lead_id,
            channel_name: lead.channel_name,
            handle,
            followers: profile.followersCount,
            bioPreview: (profile.biography ?? '').slice(0, 80),
            reason: outcome.reason,
          });
        }
      }
    }
    if (validated.length === 0) {
      resolutions.push(res);
      continue;
    }
    // Pick the one with the most followers.
    validated.sort(
      (a, b) => b.profile.followersCount - a.profile.followersCount,
    );
    const best = validated[0];
    res.chosen_handle = best.handle;
    res.chosen_followers = best.profile.followersCount;
    res.chosen_reason = best.outcome.reason;
    res.matched_keyword = best.outcome.matchedKeyword ?? null;
    resolutions.push(res);
  }

  // ---- UPDATE DB ----
  const picks = resolutions.filter((r) => r.chosen_handle !== null);
  console.log('');
  console.log(`Validated matches: ${picks.length} / ${entries.length} leads`);
  for (const r of picks) {
    await db.execute({
      sql: `UPDATE leads
               SET instagram_handle = ?,
                   instagram_url = ?,
                   instagram_source = 'apify_retry_fr',
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`,
      args: [
        r.chosen_handle!,
        `https://instagram.com/${r.chosen_handle!}`,
        r.lead_id,
      ],
    });
  }
  console.log(`Updated ${picks.length} leads in DB.`);

  // ---- Report ----
  console.log('');
  console.log('=== Sample: first 10 validated matches ===');
  const sep = '  ' + '-'.repeat(110);
  for (const r of picks.slice(0, 10)) {
    console.log(sep);
    console.log(
      `  #${String(r.lead_id).padEnd(5)} ${String(r.channel_name).padEnd(42)} niche=${r.niche}`,
    );
    console.log(
      `     -> @${r.chosen_handle}  followers=${r.chosen_followers}  reason=${r.chosen_reason}${r.matched_keyword ? ` (kw="${r.matched_keyword}")` : ''}`,
    );
    const p = profiles.get(r.chosen_handle!.toLowerCase());
    if (p?.biography) {
      const bio = p.biography.replace(/\s+/g, ' ').trim().slice(0, 130);
      console.log(`     bio: "${bio}${bio.length === 130 ? '…' : ''}"`);
    }
  }
  console.log(sep);

  // ---- False positives (profile exists + followers > 500 + rejected) ----
  if (falsePositives.length > 0) {
    console.log('');
    console.log(`=== False positives rejected by validation (${falsePositives.length}) ===`);
    for (const fp of falsePositives) {
      console.log(
        `  #${String(fp.lead_id).padEnd(5)} ${fp.channel_name.padEnd(36)} tried=@${fp.handle.padEnd(28)} followers=${String(fp.followers).padStart(7)}  reason=${fp.reason}`,
      );
      console.log(`     bio: "${fp.bioPreview.replace(/\s+/g, ' ').trim()}"`);
    }
  }

  // ---- Delta by niche ----
  console.log('');
  console.log('=== Delta by niche ===');
  const byNiche = new Map<string, number>();
  for (const r of picks) byNiche.set(r.niche, (byNiche.get(r.niche) ?? 0) + 1);
  for (const [n, c] of [...byNiche.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${n.padEnd(20)} +${c}`);
  }

  // ---- Final counts ----
  console.log('');
  console.log('=== Final FR ICP1 actifs IG coverage ===');
  const cov = await db.execute(
    `SELECT
       COUNT(*) as total_icp1,
       SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as with_ig
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))`,
  );
  const row = cov.rows[0];
  console.log(`  total_icp1 actifs : ${row.total_icp1}`);
  console.log(`  with_ig           : ${row.with_ig}`);

  // ---- Cost ----
  console.log('');
  console.log('=== Apify cost estimate ===');
  console.log(`  handles tested      : ${allHandles.length}`);
  console.log(`  profiles returned   : ${profiles.size}`);
  console.log(`  validated matches   : ${picks.length}`);
  // Apify instagram-profile-scraper: ~$0.0025-0.005 per profile result (only
  // existing profiles are billed — non-existent ones are free).
  const costLow = profiles.size * 0.0025;
  const costHigh = profiles.size * 0.005;
  console.log(`  est. cost           : ~$${costLow.toFixed(3)} — $${costHigh.toFixed(3)}`);
  console.log(`  duration            : ${((t1 - t0) / 1000).toFixed(1)}s`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Apify retry FAILED: ${(err as Error).message}`);
  process.exit(1);
});
