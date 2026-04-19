// Rollback the loose-validation updates from scripts/apify-retry-fr.ts and
// re-run with TIGHTER rules to eliminate false positives like @mariama
// (actress) matched to "Mariama DIALLO Coaching", @maxime (creative
// director) matched to "Maxime Gadras", @khalid / @ethel / @juanito_coach
// squatter accounts, etc.
//
// Tightened rules:
//   A) Candidate generator : NO single-first-name fallback. Only multi-
//      word concats / dots / underscores + niche-hint suffix.
//   B) Validator : name-token match alone is NOT enough. We require
//      (niche-keyword OR universal-biz-keyword) for any match. Name-token
//      now acts as a tie-breaker when ranking multiple valid candidates
//      (bonus score), not as a pass condition on its own.
//   C) Minimum handle length : 7 chars. Prevents @digital / @maxime /
//      @khalid style squats.
//
// Flow:
//   1. Rollback all 15 updates with instagram_source='apify_retry_fr'
//   2. Regenerate tightened candidates for the 41 leads
//   3. Single Apify run (timeout 240s so we don't get truncated)
//   4. Apply tight validation, UPDATE DB, report.
//
// Usage: tsx scripts/apify-retry-fr-rollback-and-tighten.ts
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
import { ApifyClient } from 'apify-client';

// ---- Normalization (identical to generate-ig-candidates.ts) ----
function normalize(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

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
const FILLER_PREFIX = new Set(['le', 'la', 'les', 'un', 'une', 'mon', 'ma']);
const FILLER_SUFFIX = new Set([
  'coaching', 'business', 'officiel', 'official', 'tv', 'channel',
]);
const MIN_HANDLE_LEN = 7; // reject short squats (@maxime, @khalid, @ethel, @digital, ...)
const MAX_PER_LEAD = 5;

function generateTighterCandidates(
  channelName: string,
  niche: string,
): string[] {
  const norm = normalize(channelName);
  if (!norm) return [];
  let words = norm.split(' ').filter(Boolean);
  while (words.length > 1 && FILLER_PREFIX.has(words[0])) words = words.slice(1);
  while (words.length > 1 && FILLER_SUFFIX.has(words[words.length - 1])) {
    words = words.slice(0, -1);
  }
  if (words.length === 0) return [];

  const out = new Set<string>();

  // 1. Full concat
  out.add(words.join(''));
  // 2. Dot / underscore join (only if 2+ words, otherwise identical to full)
  if (words.length > 1) out.add(words.join('.'));
  if (words.length > 1) out.add(words.join('_'));
  // 3. First+last concat (drops middles) when 3+ words
  if (words.length >= 3) {
    out.add(words[0] + words[words.length - 1]);
    out.add(words[0] + '.' + words[words.length - 1]);
  }
  // 4. Niche-hint suffix on the main base
  const hint = NICHE_HINT[niche];
  if (hint) out.add(`${words.join('')}_${hint}`);

  // Tightened: REJECT any candidate < MIN_HANDLE_LEN chars.
  // REJECT any single-word generic token (no longer emitted, but belt +
  // suspenders in case an exotic channel_name comes through).
  return [...out]
    .map((c) => c.slice(0, 30))
    .filter((c) => c.length >= MIN_HANDLE_LEN && c.length <= 30)
    .slice(0, MAX_PER_LEAD);
}

// ---- Niche keyword matrix ----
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
const UNIVERSAL_BIZ_KEYWORDS = [
  'entrepreneur', 'business', 'founder', 'ceo', 'créateur', 'createur',
  'formateur', 'freelance', 'coach', 'consultant',
];

interface TightValidationOutcome {
  passed: boolean;
  reason: string;
  kw?: string;
  bonusNameMatch: boolean;
}

interface TightLead {
  lead_id: number;
  channel_name: string;
  niche: string;
  subscribers: number;
  sub_niche: string | null;
  candidates: string[];
}

// TIGHTER: name-token alone is NOT enough. Must have niche-keyword OR biz-kw.
function validateTight(
  profile: ApifyInstagramProfile,
  lead: TightLead,
): TightValidationOutcome {
  if (profile.followersCount <= 100) {
    return { passed: false, reason: `followers=${profile.followersCount}`, bonusNameMatch: false };
  }

  const haystack = normalize(
    `${profile.biography ?? ''} ${profile.fullName ?? ''}`,
  );
  if (!haystack.trim()) {
    return { passed: false, reason: 'empty bio/fullName', bonusNameMatch: false };
  }

  // Check name-token bonus (tie-break signal only).
  const nameTokens = normalize(lead.channel_name)
    .split(/\s+/)
    .filter((t) => t.length >= 4);
  const bonusNameMatch = nameTokens.some((t) => haystack.includes(t));

  // Require niche keyword (primary signal)
  const nicheWords = NICHE_KEYWORDS[lead.niche] ?? [];
  for (const kw of nicheWords) {
    if (haystack.includes(normalize(kw))) {
      return { passed: true, reason: 'niche-keyword', kw, bonusNameMatch };
    }
  }

  // OR universal biz keyword (secondary signal — weaker but acceptable)
  for (const kw of UNIVERSAL_BIZ_KEYWORDS) {
    if (haystack.includes(normalize(kw))) {
      return {
        passed: true,
        reason: 'universal-biz-keyword',
        kw,
        bonusNameMatch,
      };
    }
  }

  return { passed: false, reason: 'no niche/biz keyword in bio', bonusNameMatch };
}

async function main() {
  if (!isApifyConfigured()) {
    console.error('APIFY_API_TOKEN missing — aborting.');
    process.exit(1);
  }

  // =========================================================
  // PHASE 1 — Rollback the 15 loose-validation matches
  // =========================================================
  console.log('PHASE 1 — rollback loose-validation updates');
  console.log('');

  console.log('  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`    OK: ${backup.path} (${backup.leadsCount} leads)`);

  const rollback = await db.execute(
    `UPDATE leads
        SET instagram_handle = NULL,
            instagram_url = NULL,
            instagram_source = NULL,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE instagram_source = 'apify_retry_fr'`,
  );
  console.log(`  rolled back: ${Number(rollback.rowsAffected ?? 0)} leads`);

  // =========================================================
  // PHASE 2 — Regenerate tighter candidates
  // =========================================================
  console.log('');
  console.log('PHASE 2 — regenerate tighter candidates (no single-first-name)');
  const scopeRes = await db.execute(
    `SELECT id, channel_name, subscribers, niche, sub_niche
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (instagram_handle IS NULL OR instagram_handle = '')
      ORDER BY subscribers DESC`,
  );
  const leads: TightLead[] = scopeRes.rows.map((r) => {
    const name = String(r.channel_name);
    const niche = String(r.niche);
    return {
      lead_id: Number(r.id),
      channel_name: name,
      niche,
      subscribers: Number(r.subscribers ?? 0),
      sub_niche: r.sub_niche === null ? null : String(r.sub_niche),
      candidates: generateTighterCandidates(name, niche),
    };
  });

  const allHandles = [...new Set(leads.flatMap((l) => l.candidates))];
  console.log(
    `  scope            : ${leads.length} FR ICP1 actifs without IG`,
  );
  console.log(`  unique candidates: ${allHandles.length}`);

  // Persist the tightened candidate list for transparency
  const outFile = path.join(
    process.cwd(),
    'data',
    'ig-candidates-fr-tight.json',
  );
  fs.writeFileSync(outFile, JSON.stringify(leads, null, 2));
  console.log(`  wrote ${outFile}`);

  // =========================================================
  // PHASE 3 — Apify run (timeout 240s)
  // =========================================================
  console.log('');
  console.log('PHASE 3 — Apify bulk run (timeout 240s)');

  const client = new ApifyClient({ token: process.env.APIFY_API_TOKEN });
  const t0 = Date.now();
  const run = await client
    .actor('apify/instagram-profile-scraper')
    .call({ usernames: allHandles }, { timeout: 240, memory: 512 });
  const { items } = await client.dataset(run.defaultDatasetId).listItems();
  const profiles = new Map<string, ApifyInstagramProfile>();
  for (const it of items) {
    const p = it as Record<string, unknown>;
    const username = ((p.username as string) || '').toLowerCase();
    if (!username) continue;
    profiles.set(username, {
      username,
      biography: (p.biography as string) || null,
      externalUrl: (p.externalUrl as string) || null,
      businessEmail: (p.businessEmail as string) || null,
      businessPhoneNumber: (p.businessPhoneNumber as string) || null,
      businessCategoryName: (p.businessCategoryName as string) || null,
      followersCount: (p.followersCount as number) || 0,
      followsCount: (p.followsCount as number) || 0,
      postsCount: (p.postsCount as number) || 0,
      isVerified: (p.isVerified as boolean) || false,
      isBusinessAccount: (p.isBusinessAccount as boolean) || false,
      fullName: (p.fullName as string) || null,
    });
  }
  void fetchInstagramProfiles; // retain import reference
  const t1 = Date.now();
  console.log(
    `  apify returned ${profiles.size} existing profiles in ${((t1 - t0) / 1000).toFixed(1)}s`,
  );

  // =========================================================
  // PHASE 4 — Tight validation + UPDATE
  // =========================================================
  console.log('');
  console.log('PHASE 4 — tight validation');
  interface Picked {
    lead_id: number;
    channel_name: string;
    niche: string;
    handle: string;
    followers: number;
    bio: string;
    fullName: string;
    reason: string;
    kw?: string;
    bonusNameMatch: boolean;
  }
  const picked: Picked[] = [];
  const fps: Picked[] = []; // profiles that exist but fail tight validation
  for (const lead of leads) {
    const existing: Array<{ handle: string; profile: ApifyInstagramProfile }> =
      [];
    for (const c of lead.candidates) {
      const p = profiles.get(c.toLowerCase());
      if (p) existing.push({ handle: c.toLowerCase(), profile: p });
    }
    if (existing.length === 0) continue;

    const validated: Array<{
      handle: string;
      profile: ApifyInstagramProfile;
      outcome: TightValidationOutcome;
    }> = [];
    for (const { handle, profile } of existing) {
      const outcome = validateTight(profile, lead);
      if (outcome.passed) validated.push({ handle, profile, outcome });
      else if (profile.followersCount > 500) {
        fps.push({
          lead_id: lead.lead_id,
          channel_name: lead.channel_name,
          niche: lead.niche,
          handle,
          followers: profile.followersCount,
          bio: (profile.biography ?? '').slice(0, 100),
          fullName: profile.fullName ?? '',
          reason: outcome.reason,
          bonusNameMatch: outcome.bonusNameMatch,
        });
      }
    }
    if (validated.length === 0) continue;

    // Rank: bonusNameMatch first, then followers.
    validated.sort((a, b) => {
      const aScore =
        (a.outcome.bonusNameMatch ? 1_000_000 : 0) + a.profile.followersCount;
      const bScore =
        (b.outcome.bonusNameMatch ? 1_000_000 : 0) + b.profile.followersCount;
      return bScore - aScore;
    });
    const best = validated[0];
    picked.push({
      lead_id: lead.lead_id,
      channel_name: lead.channel_name,
      niche: lead.niche,
      handle: best.handle,
      followers: best.profile.followersCount,
      bio: (best.profile.biography ?? '').slice(0, 100),
      fullName: best.profile.fullName ?? '',
      reason: best.outcome.reason,
      kw: best.outcome.kw,
      bonusNameMatch: best.outcome.bonusNameMatch,
    });
  }

  // UPDATE DB
  console.log(`  validated matches: ${picked.length} / ${leads.length} leads`);
  for (const p of picked) {
    await db.execute({
      sql: `UPDATE leads
               SET instagram_handle = ?,
                   instagram_url = ?,
                   instagram_source = 'apify_retry_fr',
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`,
      args: [p.handle, `https://instagram.com/${p.handle}`, p.lead_id],
    });
  }
  console.log(`  updated ${picked.length} leads`);

  // =========================================================
  // PHASE 5 — Report
  // =========================================================
  console.log('');
  console.log('=== Validated matches (full list) ===');
  const sep = '  ' + '-'.repeat(112);
  for (const p of picked) {
    console.log(sep);
    console.log(
      `  #${String(p.lead_id).padEnd(5)} ${p.channel_name.padEnd(42)} niche=${p.niche}`,
    );
    console.log(
      `     -> @${p.handle}  followers=${p.followers}  reason=${p.reason}${p.kw ? ` (kw="${p.kw}")` : ''}  nameBonus=${p.bonusNameMatch}`,
    );
    console.log(`     fullName="${p.fullName}"  bio="${p.bio.replace(/\s+/g, ' ').trim()}"`);
  }
  console.log(sep);

  if (fps.length > 0) {
    console.log('');
    console.log(
      `=== False positives rejected (profile exists, >500 followers) (${fps.length}) ===`,
    );
    for (const fp of fps) {
      console.log(
        `  #${String(fp.lead_id).padEnd(5)} ${fp.channel_name.padEnd(36)} tried=@${fp.handle.padEnd(28)} followers=${String(fp.followers).padStart(7)}  reason=${fp.reason}  nameBonus=${fp.bonusNameMatch}`,
      );
      console.log(`     bio: "${fp.bio.replace(/\s+/g, ' ').trim()}"`);
    }
  }

  // Delta by niche
  console.log('');
  console.log('=== Delta by niche ===');
  const byNiche = new Map<string, number>();
  for (const r of picked) byNiche.set(r.niche, (byNiche.get(r.niche) ?? 0) + 1);
  for (const [n, c] of [...byNiche.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${n.padEnd(20)} +${c}`);
  }

  // Final counts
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

  // Cost
  console.log('');
  console.log('=== Apify cost estimate ===');
  console.log(`  handles tested    : ${allHandles.length}`);
  console.log(`  profiles returned : ${profiles.size}`);
  console.log(`  validated matches : ${picked.length}`);
  const costLow = profiles.size * 0.0025;
  const costHigh = profiles.size * 0.005;
  console.log(`  est. cost         : ~$${costLow.toFixed(3)} — $${costHigh.toFixed(3)}`);
  console.log(`  duration          : ${((t1 - t0) / 1000).toFixed(1)}s`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`FAILED: ${(err as Error).message}`);
  process.exit(1);
});
