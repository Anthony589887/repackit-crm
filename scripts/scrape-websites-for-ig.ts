// Deep-scrape personal websites of FR ICP1 actifs (no IG yet, has website)
// to extract Instagram handles linked from homepage / common sub-pages.
//
// Strategy per lead:
//   1. Fetch homepage (HTTP timeout 10s, follow redirects).
//   2. Extract every href matching instagram\.com/<handle>/?
//   3. If none, retry on a short list of common sub-pages: /contact,
//      /about, /a-propos, /suis-moi, /reseaux-sociaux, /reseaux, /liens
//      (stop at the first page that yields an IG link).
//   4. Apply tight validation:
//         - handle length 4-30 chars
//         - not in BLACKLIST (generic IG landing pages, not creators)
//         - shares a ≥3-char substring with a normalized channel_name token
//
// Then do ONE bulk Apify profile-scraper run on all candidate handles, and
// keep only leads whose profile has followers > 100 AND bio contains at
// least one niche-specific or universal-business keyword (same matrix as
// scripts/apify-retry-fr-rollback-and-tighten.ts).
//
// Source tag: instagram_source = 'website_deep_scrape'.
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
import { isApifyConfigured, type ApifyInstagramProfile } from '../lib/apify';
import { ApifyClient } from 'apify-client';

// ---- Config ----
const FETCH_TIMEOUT_MS = 10_000;
const DELAY_BETWEEN_LEADS_MS = 600; // polite pacing
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// Instagram generic / landing routes that should never be used as a handle.
const IG_BLACKLIST = new Set([
  'home', 'contact', 'accueil', 'login', 'signup', 'explore', 'p',
  'reels', 'stories', 'tv', 'about', 'help', 'privacy', 'terms',
  'support', 'developer', 'accounts', 'legal', 'directory', 'web',
  'igtv', 'search', 'session', 'robots.txt', 'favicon.ico',
]);

const SUB_PAGES = [
  '/contact',
  '/a-propos',
  '/about',
  '/suis-moi',
  '/reseaux-sociaux',
  '/reseaux',
  '/liens',
  '/links',
];

// Niche matrix — duplicated from apify-retry-fr-rollback-and-tighten.ts so
// this script stays self-contained (no new lib files, per rules).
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

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

// Normalize a URL so /contact and /contact/ are the same, and we can safely
// resolve relative paths.
function joinUrl(baseUrl: string, subPath: string): string | null {
  try {
    const u = new URL(baseUrl);
    return new URL(subPath, `${u.protocol}//${u.host}`).toString();
  } catch {
    return null;
  }
}

async function fetchHtml(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('text/html') && !ct.includes('application/xhtml')) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Tight regex: instagram.com/<handle>, optional trailing / or ?, no path
// after the handle — so /explore/p/... and /reels/... are filtered.
const IG_REGEX = /instagram\.com\/([a-zA-Z0-9_.]{3,30})(?:[/?#]|$)/g;

function extractIgHandles(html: string): string[] {
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  IG_REGEX.lastIndex = 0;
  while ((m = IG_REGEX.exec(html)) !== null) {
    out.add(m[1].toLowerCase());
  }
  return [...out];
}

function isNameCoherent(handle: string, channelName: string): boolean {
  const h = normalize(handle).replace(/[^a-z0-9]/g, '');
  const tokens = normalize(channelName)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  // Share a >=3-char substring with any token
  for (const t of tokens) {
    for (let i = 0; i <= t.length - 3; i++) {
      const sub = t.slice(i, i + 3);
      if (h.includes(sub)) return true;
    }
  }
  return false;
}

function validHandleCandidate(handle: string, channelName: string): boolean {
  const h = handle.toLowerCase();
  if (h.length < 4 || h.length > 30) return false;
  if (IG_BLACKLIST.has(h)) return false;
  // Instagram usernames can't start/end with a dot, and can't have consecutive dots.
  if (h.startsWith('.') || h.endsWith('.') || h.includes('..')) return false;
  // Must only contain the IG-allowed charset.
  if (!/^[a-z0-9_.]+$/.test(h)) return false;
  if (!isNameCoherent(h, channelName)) return false;
  return true;
}

interface Lead {
  id: number;
  channel_name: string;
  niche: string;
  website_url: string;
}

interface ScrapeResult {
  lead_id: number;
  channel_name: string;
  niche: string;
  website_url: string;
  fetched: boolean;
  error: string | null;
  rawHandlesFound: string[];
  validCandidates: string[];
  sourcePage: string | null; // which URL produced the candidates
}

async function scrapeLead(lead: Lead): Promise<ScrapeResult> {
  const res: ScrapeResult = {
    lead_id: lead.id,
    channel_name: lead.channel_name,
    niche: lead.niche,
    website_url: lead.website_url,
    fetched: false,
    error: null,
    rawHandlesFound: [],
    validCandidates: [],
    sourcePage: null,
  };

  // Try homepage first.
  let html = await fetchHtml(lead.website_url);
  if (html !== null) {
    res.fetched = true;
    const raw = extractIgHandles(html);
    if (raw.length > 0) {
      res.rawHandlesFound = raw;
      res.validCandidates = raw.filter((h) =>
        validHandleCandidate(h, lead.channel_name),
      );
      res.sourcePage = lead.website_url;
    }
  } else {
    res.error = 'homepage fetch failed or non-HTML';
  }

  // If no handles yet, probe sub-pages one by one.
  if (res.validCandidates.length === 0 && res.fetched) {
    for (const sub of SUB_PAGES) {
      const subUrl = joinUrl(lead.website_url, sub);
      if (!subUrl) continue;
      const subHtml = await fetchHtml(subUrl);
      if (!subHtml) continue;
      const raw = extractIgHandles(subHtml);
      if (raw.length === 0) continue;
      const valid = raw.filter((h) =>
        validHandleCandidate(h, lead.channel_name),
      );
      if (valid.length > 0) {
        res.rawHandlesFound = [...res.rawHandlesFound, ...raw];
        res.validCandidates = valid;
        res.sourcePage = subUrl;
        break; // first hit wins
      }
    }
  }

  return res;
}

function validateBio(
  profile: ApifyInstagramProfile,
  niche: string,
): { passed: boolean; reason: string; kw?: string } {
  if (profile.followersCount <= 100) {
    return { passed: false, reason: `followers=${profile.followersCount}` };
  }
  const haystack = normalize(
    `${profile.biography ?? ''} ${profile.fullName ?? ''}`,
  );
  if (!haystack.trim()) {
    return { passed: false, reason: 'empty bio/fullName' };
  }
  const nicheWords = NICHE_KEYWORDS[niche] ?? [];
  for (const kw of nicheWords) {
    if (haystack.includes(normalize(kw))) {
      return { passed: true, reason: 'niche-keyword', kw };
    }
  }
  for (const kw of UNIVERSAL_BIZ_KEYWORDS) {
    if (haystack.includes(normalize(kw))) {
      return { passed: true, reason: 'universal-biz-keyword', kw };
    }
  }
  return { passed: false, reason: 'no niche/biz keyword' };
}

async function main() {
  if (!isApifyConfigured()) {
    console.error('APIFY_API_TOKEN missing — aborting.');
    process.exit(1);
  }

  // ---- Scope ----
  const scopeRes = await db.execute(
    `SELECT id, channel_name, niche, website_url
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (instagram_handle IS NULL OR instagram_handle = '')
        AND website_url IS NOT NULL AND website_url != ''
      ORDER BY subscribers DESC`,
  );
  const leads: Lead[] = scopeRes.rows.map((r) => ({
    id: Number(r.id),
    channel_name: String(r.channel_name),
    niche: String(r.niche),
    website_url: String(r.website_url),
  }));
  console.log(`Scope: ${leads.length} FR ICP1 actifs sans IG avec website`);
  for (const l of leads.slice(0, 10)) {
    console.log(
      `  #${String(l.id).padEnd(5)} ${l.channel_name.padEnd(38)} niche=${String(l.niche).padEnd(18)} ${l.website_url}`,
    );
  }
  if (leads.length > 10) console.log(`  ... (+${leads.length - 10} more)`);
  console.log('');

  if (leads.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  // ---- Backup ----
  console.log('Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);

  // ---- Phase 1 : HTTP deep-scrape each website ----
  console.log('');
  console.log('=== Phase 1: HTTP scrape websites ===');
  const t0 = Date.now();
  const results: ScrapeResult[] = [];
  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const tag = `[${String(i + 1).padStart(2)}/${leads.length}] #${String(lead.id).padEnd(5)} ${lead.channel_name.padEnd(32).slice(0, 32)}`;
    const r = await scrapeLead(lead);
    results.push(r);
    const got = r.validCandidates.length > 0;
    const label = !r.fetched
      ? 'FAIL fetch'
      : got
        ? `found ${r.validCandidates.join(',')}${r.sourcePage !== lead.website_url ? ` via ${r.sourcePage?.replace(lead.website_url, '').slice(0, 30)}` : ''}`
        : r.rawHandlesFound.length > 0
          ? `raw=${r.rawHandlesFound.slice(0, 3).join(',')} all rejected`
          : 'no IG link on site';
    console.log(`${tag}  ${label}`);
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, DELAY_BETWEEN_LEADS_MS));
    }
  }
  const t1 = Date.now();
  console.log(`Phase 1 done in ${((t1 - t0) / 1000).toFixed(1)}s`);

  const withCandidates = results.filter((r) => r.validCandidates.length > 0);
  const allCandidates = [
    ...new Set(withCandidates.flatMap((r) => r.validCandidates)),
  ];
  console.log('');
  console.log(`Websites fetched       : ${results.filter((r) => r.fetched).length} / ${results.length}`);
  console.log(`Fetch failures         : ${results.filter((r) => !r.fetched).length}`);
  console.log(`Websites with valid IG : ${withCandidates.length}`);
  console.log(`Unique candidate handles : ${allCandidates.length}`);

  if (allCandidates.length === 0) {
    console.log('\nNo candidate handles to validate — nothing to do.');
    return;
  }

  // ---- Phase 2 : Apify bulk validation ----
  console.log('');
  console.log(`=== Phase 2: Apify validation on ${allCandidates.length} handles ===`);
  const apifyT0 = Date.now();
  const client = new ApifyClient({ token: process.env.APIFY_API_TOKEN });
  const run = await client
    .actor('apify/instagram-profile-scraper')
    .call({ usernames: allCandidates }, { timeout: 240, memory: 512 });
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
  const apifyT1 = Date.now();
  console.log(
    `  apify returned ${profiles.size} / ${allCandidates.length} existing profiles in ${((apifyT1 - apifyT0) / 1000).toFixed(1)}s`,
  );

  // ---- Phase 3 : pick + update ----
  interface Picked {
    lead_id: number;
    channel_name: string;
    niche: string;
    website_url: string;
    source_page: string;
    handle: string;
    followers: number;
    fullName: string;
    bio: string;
    reason: string;
    kw?: string;
  }
  const picks: Picked[] = [];
  const rejected: Array<{
    lead_id: number;
    channel_name: string;
    handle: string;
    followers: number;
    bio: string;
    reason: string;
  }> = [];

  for (const r of withCandidates) {
    const existing: Array<{
      handle: string;
      profile: ApifyInstagramProfile;
    }> = [];
    for (const c of r.validCandidates) {
      const p = profiles.get(c);
      if (p) existing.push({ handle: c, profile: p });
    }
    if (existing.length === 0) continue;

    const validated: Array<{
      handle: string;
      profile: ApifyInstagramProfile;
      outcome: ReturnType<typeof validateBio>;
    }> = [];
    for (const { handle, profile } of existing) {
      const outcome = validateBio(profile, r.niche);
      if (outcome.passed) {
        validated.push({ handle, profile, outcome });
      } else if (profile.followersCount > 500) {
        rejected.push({
          lead_id: r.lead_id,
          channel_name: r.channel_name,
          handle,
          followers: profile.followersCount,
          bio: (profile.biography ?? '').slice(0, 100),
          reason: outcome.reason,
        });
      }
    }
    if (validated.length === 0) continue;
    validated.sort(
      (a, b) => b.profile.followersCount - a.profile.followersCount,
    );
    const best = validated[0];
    picks.push({
      lead_id: r.lead_id,
      channel_name: r.channel_name,
      niche: r.niche,
      website_url: r.website_url,
      source_page: r.sourcePage ?? r.website_url,
      handle: best.handle,
      followers: best.profile.followersCount,
      fullName: best.profile.fullName ?? '',
      bio: (best.profile.biography ?? '').slice(0, 100),
      reason: best.outcome.reason,
      kw: best.outcome.kw,
    });
  }

  console.log('');
  console.log(`Validated matches: ${picks.length} / ${withCandidates.length} leads with candidates`);

  // ---- UPDATE DB ----
  for (const p of picks) {
    await db.execute({
      sql: `UPDATE leads
               SET instagram_handle = ?,
                   instagram_url = ?,
                   instagram_source = 'website_deep_scrape',
                   notes = CASE
                             WHEN notes IS NULL OR notes = ''
                               THEN 'IG handle découvert via website scrape: ' || ?
                             ELSE notes || ' | IG handle découvert via website scrape: ' || ?
                           END,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`,
      args: [
        p.handle,
        `https://instagram.com/${p.handle}`,
        p.source_page,
        p.source_page,
        p.lead_id,
      ],
    });
  }
  console.log(`Updated ${picks.length} leads in DB.`);

  // ---- Report ----
  console.log('');
  console.log('=== Validated matches (full list) ===');
  const sep = '  ' + '-'.repeat(112);
  for (const p of picks) {
    console.log(sep);
    console.log(
      `  #${String(p.lead_id).padEnd(5)} ${p.channel_name.padEnd(42)} niche=${p.niche}`,
    );
    console.log(
      `     website  : ${p.website_url}${p.source_page !== p.website_url ? ` (via ${p.source_page.replace(p.website_url, '')})` : ''}`,
    );
    console.log(
      `     -> @${p.handle}  followers=${p.followers}  reason=${p.reason}${p.kw ? ` (kw="${p.kw}")` : ''}`,
    );
    console.log(
      `     fullName="${p.fullName}"  bio="${p.bio.replace(/\s+/g, ' ').trim()}"`,
    );
  }
  console.log(sep);

  // Rejected (interesting — profile exists but bio mismatched)
  if (rejected.length > 0) {
    console.log('');
    console.log(
      `=== Rejected by validation (profile exists, >500 followers) (${rejected.length}) ===`,
    );
    for (const r of rejected) {
      console.log(
        `  #${String(r.lead_id).padEnd(5)} ${r.channel_name.padEnd(36)} @${r.handle.padEnd(28)} followers=${String(r.followers).padStart(7)}  reason=${r.reason}`,
      );
      console.log(`     bio: "${r.bio.replace(/\s+/g, ' ').trim()}"`);
    }
  }

  // Fetch failures (for the anomalies report)
  const failed = results.filter((r) => !r.fetched);
  const zeroIg = results.filter(
    (r) => r.fetched && r.rawHandlesFound.length === 0,
  );
  const allRejected = results.filter(
    (r) =>
      r.fetched &&
      r.rawHandlesFound.length > 0 &&
      r.validCandidates.length === 0,
  );
  console.log('');
  console.log('=== Anomalies ===');
  console.log(`  website fetch failures : ${failed.length}`);
  for (const r of failed.slice(0, 10)) {
    console.log(
      `    #${String(r.lead_id).padEnd(5)} ${r.channel_name.padEnd(36)} ${r.website_url}`,
    );
  }
  if (failed.length > 10) console.log(`    ... (+${failed.length - 10} more)`);
  console.log(`  websites with 0 IG link : ${zeroIg.length}`);
  console.log(`  websites all-rejected   : ${allRejected.length} (IG link found but handle blacklisted/generic)`);
  if (allRejected.length > 0) {
    for (const r of allRejected.slice(0, 5)) {
      console.log(
        `    #${String(r.lead_id).padEnd(5)} ${r.channel_name.padEnd(36)} raw=[${r.rawHandlesFound.slice(0, 3).join(',')}]`,
      );
    }
  }

  // Delta by niche
  console.log('');
  console.log('=== Delta by niche ===');
  const byNiche = new Map<string, number>();
  for (const p of picks) byNiche.set(p.niche, (byNiche.get(p.niche) ?? 0) + 1);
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
  const totalSeconds = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('');
  console.log('=== Costs ===');
  console.log(`  HTTP scrapes      : ${results.length} + subpages (free)`);
  console.log(`  Apify handles     : ${allCandidates.length}`);
  console.log(`  Apify profiles    : ${profiles.size}`);
  const costLow = profiles.size * 0.0025;
  const costHigh = profiles.size * 0.005;
  console.log(`  est. Apify cost   : ~$${costLow.toFixed(3)} — $${costHigh.toFixed(3)}`);
  console.log(`  total duration    : ${totalSeconds}s`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`FAILED: ${(err as Error).message}`);
  process.exit(1);
});
