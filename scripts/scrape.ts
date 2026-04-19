#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

// Load .env.local manually before importing anything that uses env vars
(function loadEnv() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
})();

import {
  clearEmailAndMarkInvalid,
  db,
  getLeads,
  getUnclassifiedLeads,
  getUnenrichedLeads,
  getUnverifiedEmails,
  updateEmailVerification,
  updateLeadContacts,
  upsertLead,
} from '../lib/db';
import { enrichBatchViaApify } from '../lib/enrichment';
import { isApifyConfigured } from '../lib/apify';
import { classifyBatch, isClaudeConfigured } from '../lib/classify';
import {
  isZeroBounceConfigured,
  shouldDiscardEmail,
  verifyEmail,
} from '../lib/emailVerify';
import {
  getCategoriesByIcp,
  getCategoryById,
  type ScrapingCategory,
} from '../lib/categories';
import type { InValue } from '@libsql/client';
import {
  channelToLead,
  getChannelDetails,
  resolveHandleToChannelId,
  searchChannels,
  YouTubeApiError,
} from '../lib/youtube';
import { enrichLeadFull } from '../lib/enrichment';
import type { Icp } from '../lib/icp';
import { daysSinceLastVideo, isInactive } from '../lib/activity';

const VALID_ICPS: ReadonlySet<Icp> = new Set<Icp>(['icp1', 'icp2', 'icp3']);

function parseIcpFlag(value: unknown): Icp | null | undefined {
  if (value === undefined || value === true) return undefined;
  const s = String(value).toLowerCase();
  if (s === 'null' || s === 'none') return null;
  if (VALID_ICPS.has(s as Icp)) return s as Icp;
  console.error(`❌ Invalid --icp value: ${s} (expected icp1/icp2/icp3)`);
  process.exit(1);
}

// ---------------- args ----------------
interface Args {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const command = argv[0] ?? '';
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { command, positional, flags };
}

function requireApiKey(): string {
  const k = process.env.YOUTUBE_API_KEY;
  if (!k || k === 'placeholder_change_me') {
    console.error('❌ YOUTUBE_API_KEY missing or not set in .env.local');
    process.exit(1);
  }
  return k;
}

// ---------------- search command ----------------
async function cmdSearch(args: Args): Promise<void> {
  const apiKey = requireApiKey();
  const query = args.positional[0];
  const niche = String(args.flags.niche ?? '').trim();
  const minSubs = parseInt(String(args.flags['min-subs'] ?? '0'), 10) || 0;
  const maxSubsRaw = parseInt(String(args.flags['max-subs'] ?? '0'), 10);
  const maxSubs = maxSubsRaw > 0 ? maxSubsRaw : Number.POSITIVE_INFINITY;
  const icpFlag = parseIcpFlag(args.flags.icp);

  if (!query) {
    console.error(
      'Usage: npm run scrape -- search "query" --niche NICHE [--min-subs N] [--max-subs N] [--icp icp1|icp2|icp3]',
    );
    process.exit(1);
  }
  if (!niche) {
    console.error('❌ --niche is required');
    process.exit(1);
  }

  console.log(`🔎 Searching "${query}" (niche: ${niche}) ...`);
  let ids: string[];
  try {
    ids = await searchChannels(apiKey, query);
  } catch (err) {
    if (err instanceof YouTubeApiError && err.code === 403) {
      console.error(`❌ YouTube API 403: ${err.message}`);
      console.error('   Likely quota exceeded or invalid API key. Stopping.');
      process.exit(1);
    }
    throw err;
  }
  console.log(`   Got ${ids.length} candidate channels, fetching details...`);

  const channels = await getChannelDetails(apiKey, ids);

  let inRange = 0;
  let newImports = 0;
  let existing = 0;
  let withEmail = 0;
  let withInstagram = 0;

  async function channelExists(channelId: string): Promise<boolean> {
    const res = await db.execute({
      sql: 'SELECT id FROM leads WHERE channel_id = ?',
      args: [channelId as InValue],
    });
    return res.rows.length > 0;
  }

  for (const ch of channels) {
    const subs = parseInt(ch.statistics.subscriberCount ?? '0', 10) || 0;
    if (subs < minSubs || subs > maxSubs) continue;
    inRange++;
    const wasExisting = await channelExists(ch.id);
    const lead = await channelToLead(ch, niche, query, icpFlag, undefined, apiKey);
    try {
      await upsertLead(lead);
      if (wasExisting) existing++;
      else newImports++;
      if (lead.email) withEmail++;
      if (lead.instagram_handle) withInstagram++;
    } catch (err) {
      console.error(
        `   ⚠️ Failed to upsert ${ch.snippet.title}: ${(err as Error).message}`,
      );
    }
  }

  console.log('');
  console.log(`✅ Search "${query}" (niche: ${niche})`);
  console.log(`Found: ${channels.length} channels`);
  const rangeLabel =
    maxSubs === Number.POSITIVE_INFINITY ? `${minSubs}+` : `${minSubs}-${maxSubs}`;
  console.log(`In range (${rangeLabel}): ${inRange}`);
  console.log(`New imports: ${newImports}`);
  console.log(`Already in DB: ${existing}`);
  console.log(`With email: ${withEmail}`);
  console.log(`With Instagram: ${withInstagram}`);
  if (icpFlag !== undefined) {
    console.log(`ICP: ${icpFlag ?? 'null (unclassified)'} (forced)`);
  }
}

// ---------------- import command ----------------
async function cmdImport(args: Args): Promise<void> {
  const apiKey = requireApiKey();
  const url = args.positional[0];
  const niche = String(args.flags.niche ?? '').trim();
  const icpFlag = parseIcpFlag(args.flags.icp);

  if (!url) {
    console.error('Usage: npm run scrape -- import "URL" --niche NICHE [--icp icp1|icp2|icp3]');
    process.exit(1);
  }
  if (!niche) {
    console.error('❌ --niche is required');
    process.exit(1);
  }

  let channelId: string | null = null;
  const handleMatch = url.match(/youtube\.com\/@([a-zA-Z0-9_.\-]+)/);
  const idMatch = url.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_\-]+)/);

  if (idMatch) {
    channelId = idMatch[1];
  } else if (handleMatch) {
    channelId = await resolveHandleToChannelId(apiKey, handleMatch[1]);
  } else if (url.startsWith('@')) {
    channelId = await resolveHandleToChannelId(apiKey, url);
  } else if (url.startsWith('UC')) {
    channelId = url;
  }

  if (!channelId) {
    console.error(`❌ Could not resolve channel from: ${url}`);
    process.exit(1);
  }

  const channels = await getChannelDetails(apiKey, [channelId]);
  if (channels.length === 0) {
    console.error(`❌ Channel not found: ${channelId}`);
    process.exit(1);
  }
  const lead = await channelToLead(
    channels[0],
    niche,
    null,
    icpFlag,
    undefined,
    apiKey,
  );
  const result = await upsertLead(lead);
  console.log(
    `✅ Imported ${result.channel_name} (${result.subscribers.toLocaleString()} subs, niche: ${niche}, icp: ${result.icp ?? '—'})`,
  );
  console.log(`   Email: ${result.email ?? '—'}`);
  console.log(`   Instagram: ${result.instagram_handle ?? '—'}`);
  console.log(`   LinkedIn: ${result.linkedin_url ?? '—'}`);
}

// ---------------- enrich command ----------------
async function cmdEnrich(args: Args): Promise<void> {
  const limit = parseInt(String(args.flags.limit ?? '20'), 10) || 20;
  const useApify = args.flags.apify === true || args.flags.apify === 'true';

  if (useApify) {
    if (!isApifyConfigured()) {
      console.error('❌ APIFY_API_TOKEN not configured in .env.local');
      process.exit(1);
    }
    const leads = await getUnenrichedLeads(limit);
    if (leads.length === 0) {
      console.log('0 leads to enrich.');
      return;
    }
    console.log(`🧪 [Apify] Enriching ${leads.length} leads via Instagram Profile Scraper...`);
    const r = await enrichBatchViaApify(leads);
    console.log('');
    console.log('✅ [Apify] Enrichment complete');
    console.log(`Processed: ${r.processed}`);
    console.log(`Emails found: ${r.emailsFound}`);
    console.log(`Websites found: ${r.websitesFound}`);
    console.log(`Errors (no profile data): ${r.errors}`);
    return;
  }

  const leads = await getUnenrichedLeads(limit);
  if (leads.length === 0) {
    console.log('0 leads to enrich.');
    return;
  }

  const levelStats = {
    aboutAttempted: 0,
    aboutSucceeded: 0,
    aboutEmails: 0,
    igAttempted: 0,
    igSucceeded: 0,
    igEmails: 0,
    igRateLimited: 0,
    webAttempted: 0,
    webSucceeded: 0,
    webEmails: 0,
    totalEmails: 0,
    totalInstagrams: 0,
    totalLinkedins: 0,
  };

  let igBlocked = false;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const handle = lead.custom_url ?? lead.channel_name;
    const cleanHandle = handle.startsWith('@') ? handle : `@${handle}`;
    const label = `[${i + 1}/${leads.length}] ${cleanHandle}`;

    try {
      const r = await enrichLeadFull(lead, { skipInstagramBio: igBlocked });

      // Persist
      await updateLeadContacts(lead.id, {
        email: r.email ?? null,
        email_source: r.emailSource ?? null,
        email_verified: r.emailVerified ?? null,
        email_verified_at: r.emailVerifiedAt ?? null,
        instagram_handle: r.instagramHandle ?? null,
        instagram_url: r.instagramUrl ?? null,
        instagram_source: r.instagramSource ?? null,
        linkedin_url: r.linkedinUrl ?? null,
        website_url: r.websiteUrl ?? null,
        all_links: r.allLinks.length ? JSON.stringify(r.allLinks) : null,
        about_page_fetched: r.aboutPageFetched,
        ig_bio_fetched: r.igBioFetched,
        website_fetched: r.websiteFetched,
        enriched_at: new Date().toISOString(),
      });

      // Stats
      if (r.levelsAttempted.includes('about_page')) levelStats.aboutAttempted++;
      if (r.levelsSucceeded.includes('about_page')) levelStats.aboutSucceeded++;
      if (r.emailFoundAt === 'about_page') levelStats.aboutEmails++;
      if (r.levelsAttempted.includes('instagram_bio')) levelStats.igAttempted++;
      if (r.levelsSucceeded.includes('instagram_bio')) levelStats.igSucceeded++;
      if (r.emailFoundAt === 'instagram_bio') levelStats.igEmails++;
      if (r.igRateLimited) levelStats.igRateLimited++;
      if (r.levelsAttempted.includes('website')) levelStats.webAttempted++;
      if (r.levelsSucceeded.includes('website')) levelStats.webSucceeded++;
      if (r.emailFoundAt === 'website') levelStats.webEmails++;
      if (r.newEmail) levelStats.totalEmails++;
      if (r.newInstagram) levelStats.totalInstagrams++;
      if (r.newLinkedin) levelStats.totalLinkedins++;

      // Per-lead log
      const aboutMark = r.levelsAttempted.includes('about_page')
        ? r.levelsSucceeded.includes('about_page')
          ? '✅'
          : '⚠️'
        : 'skipped';
      const igMark = r.levelsAttempted.includes('instagram_bio')
        ? r.igRateLimited
          ? '⛔ blocked'
          : r.emailFoundAt === 'instagram_bio'
            ? '✅ email found'
            : r.levelsSucceeded.includes('instagram_bio')
              ? '✅ no email'
              : '⚠️ failed'
        : igBlocked
          ? 'skipped (rate-limited)'
          : 'skipped';
      const webMark = r.levelsAttempted.includes('website')
        ? r.emailFoundAt === 'website'
          ? '✅ email found'
          : r.levelsSucceeded.includes('website')
            ? '✅ no email'
            : '⚠️ failed'
        : 'skipped';

      const summary = r.email
        ? ` → ${r.email} (from ${r.emailSource})`
        : '';
      console.log(
        `${label} — About: ${aboutMark} | IG bio: ${igMark} | Website: ${webMark}${summary}`,
      );

      // Stop Level-3 for remaining leads if rate-limited
      if (r.igRateLimited && !igBlocked) {
        igBlocked = true;
        console.log(
          `[IG] Rate limited after ${levelStats.igAttempted} profile${levelStats.igAttempted === 1 ? '' : 's'}, stopping IG enrichment for remaining leads`,
        );
      }
    } catch (err) {
      console.log(`${label} — ⚠️ error: ${(err as Error).message}`);
    }

    if (i < leads.length - 1) {
      // Base delay + extra if we just fetched IG
      const didIg = !igBlocked;
      await new Promise((r) => setTimeout(r, didIg ? 3000 : 2000));
    }
  }

  console.log('');
  console.log('✅ Enrichment v2 complete');
  console.log(`Processed: ${leads.length}`);
  console.log(
    `Level 2 (About page): ${levelStats.aboutSucceeded}/${levelStats.aboutAttempted} fetched, ${levelStats.aboutEmails} emails found`,
  );
  console.log(
    `Level 3 (IG bio): ${levelStats.igSucceeded}/${levelStats.igAttempted} fetched, ${levelStats.igEmails} emails found, ${levelStats.igRateLimited} rate-limited`,
  );
  console.log(
    `Level 4 (Website): ${levelStats.webSucceeded}/${levelStats.webAttempted} fetched, ${levelStats.webEmails} emails found`,
  );
  console.log(`Total emails found this run: ${levelStats.totalEmails}`);
  console.log(`Total Instagram found this run: ${levelStats.totalInstagrams}`);
  console.log(`Total LinkedIn found this run: ${levelStats.totalLinkedins}`);
}

// ---------------- classify command ----------------
async function cmdClassify(args: Args): Promise<void> {
  if (!isClaudeConfigured()) {
    console.error('❌ ANTHROPIC_API_KEY not configured in .env.local');
    process.exit(1);
  }
  const limit = parseInt(String(args.flags.limit ?? '50'), 10) || 50;
  const force = args.flags.force === true || args.flags.force === 'true';

  const leads = force
    ? (await getLeads({})).slice(0, limit)
    : await getUnclassifiedLeads(limit);

  if (leads.length === 0) {
    console.log('0 leads to classify.');
    return;
  }

  console.log(`🤖 Classifying ${leads.length} leads via Claude Haiku...`);
  const stats = await classifyBatch(leads);

  stats.details.forEach((d, i) => {
    const icpLabel = d.icp ?? '—';
    const sub = d.sub_niche ? `/${d.sub_niche}` : '';
    console.log(
      `[${i + 1}/${stats.processed}] ${d.channel_name} — ${icpLabel} (${d.niche}${sub}) [${d.confidence}]`,
    );
  });

  console.log('');
  console.log('✅ Classification complete');
  console.log(`Classified: ${stats.classified}/${stats.processed}`);
  const byIcp = Object.entries(stats.byIcp)
    .map(([k, v]) => `${k.toUpperCase()}: ${v}`)
    .join(', ');
  if (byIcp) console.log(byIcp);
  console.log(`Errors: ${stats.errors}`);
}

// ---------------- verify-emails command ----------------
async function cmdVerifyEmails(args: Args): Promise<void> {
  if (!isZeroBounceConfigured()) {
    console.error('❌ ZEROBOUNCE_API_KEY not configured in .env.local');
    process.exit(1);
  }
  const limit = parseInt(String(args.flags.limit ?? '50'), 10) || 50;
  const leads = await getUnverifiedEmails(limit);
  if (leads.length === 0) {
    console.log('0 emails to verify.');
    return;
  }

  let valid = 0;
  let invalid = 0;
  let catchAll = 0;
  let unknown = 0;
  const now = () => new Date().toISOString();

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    if (!lead.email) continue;
    const label = `[${i + 1}/${leads.length}] ${lead.email}`;
    try {
      const v = await verifyEmail(lead.email);
      if (shouldDiscardEmail(v.status)) {
        await clearEmailAndMarkInvalid(lead.id, now());
        invalid++;
        console.log(`${label} → ❌ ${v.status} → email supprimé du lead`);
      } else {
        await updateEmailVerification(lead.id, v.status, now());
        if (v.status === 'valid') {
          valid++;
          console.log(`${label} → ✅ valid`);
        } else if (v.status === 'catch-all') {
          catchAll++;
          console.log(`${label} → ⚠️ catch-all`);
        } else {
          unknown++;
          console.log(`${label} → ? ${v.status}`);
        }
      }
    } catch (err) {
      console.error(`${label} — error: ${(err as Error).message}`);
    }
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  console.log('');
  console.log('✅ Verification complete');
  console.log(`Valid: ${valid}`);
  console.log(`Invalid: ${invalid} (removed)`);
  console.log(`Catch-all: ${catchAll}`);
  console.log(`Unknown: ${unknown}`);
}

// ---------------- scrape-category command ----------------
async function runCategoryCli(category: ScrapingCategory): Promise<{
  queriesRun: number;
  found: number;
  inRange: number;
  newLeads: number;
  skipped: number;
  skippedInactive: number;
}> {
  const apiKey = requireApiKey();
  let found = 0;
  let inRange = 0;
  let newLeads = 0;
  let skipped = 0;
  let skippedInactive = 0;
  let queriesRun = 0;

  async function exists(channelId: string): Promise<boolean> {
    const r = await db.execute({
      sql: 'SELECT id FROM leads WHERE channel_id = ?',
      args: [channelId as InValue],
    });
    return r.rows.length > 0;
  }

  for (const query of category.queries) {
    let qFound = 0;
    let qInRange = 0;
    let qNew = 0;
    let qSkippedDedup = 0;
    let qSkippedInactive = 0;
    try {
      // Steer YouTube toward the target language so FR queries don't bring
      // back anglophone creators (and vice versa).
      const ids = await searchChannels(apiKey, query, 20, category.language);
      queriesRun++;
      const channels = await getChannelDetails(apiKey, ids);
      found += channels.length;
      qFound = channels.length;
      for (const ch of channels) {
        const subs = parseInt(ch.statistics.subscriberCount ?? '0', 10) || 0;
        if (
          subs < category.subscribers_min ||
          subs > category.subscribers_max
        )
          continue;
        inRange++;
        qInRange++;
        const wasExisting = await exists(ch.id);
        // Override the country-inferred market/language with the category's
        // own values so a FR-targeted query forces target_market='fr' even
        // when YouTube's `country` field is missing or incorrect. Also
        // fetches last_video_published_at (2 units/channel).
        const lead = await channelToLead(
          ch,
          category.niche,
          query,
          category.icp,
          {
            targetMarket: category.target_market,
            language: category.language,
            subNiche: category.sub_niche ?? null,
          },
          apiKey,
        );
        // Activity filter — strict 90 days. Inactive channels never land in
        // the DB (no soft delete needed after the fact).
        if (isInactive(lead.last_video_published_at ?? null)) {
          const d = daysSinceLastVideo(lead.last_video_published_at ?? null);
          console.log(
            `   - skip inactive: ${ch.snippet.title} (last video ${d ?? '?'}d ago)`,
          );
          skippedInactive++;
          qSkippedInactive++;
          continue;
        }
        try {
          await upsertLead(lead);
          if (wasExisting) {
            skipped++;
            qSkippedDedup++;
          } else {
            newLeads++;
            qNew++;
          }
        } catch {
          skipped++;
          qSkippedDedup++;
        }
      }
    } catch (err) {
      if (err instanceof YouTubeApiError) {
        console.error(`   ⚠️ YouTube API ${err.code}: ${err.message}`);
        continue;
      }
      throw err;
    }
    console.log(
      `   query "${query}" — videos=${qFound} in_range=${qInRange} new=${qNew} dedup=${qSkippedDedup} inactive=${qSkippedInactive}`,
    );
    await new Promise((r) => setTimeout(r, 2000));
  }

  return { queriesRun, found, inRange, newLeads, skipped, skippedInactive };
}

// ---------------- scrape-category-pilot --dry-run ----------------
// Prints the exact plan that scrape-category would execute, without making
// any external API calls. Used to validate a new FR category before burning
// YouTube quota on it.
async function cmdScrapeCategoryPilot(args: Args): Promise<void> {
  const id = String(args.flags.category ?? '').trim();
  const dryRun = args.flags['dry-run'] === true || args.flags['dry-run'] === 'true';
  if (!id) {
    console.error(
      'Usage: npm run scrape -- scrape-category-pilot --category CATEGORY_ID --dry-run',
    );
    process.exit(1);
  }
  const cat = getCategoryById(id);
  if (!cat) {
    console.error(`❌ Unknown category: ${id}`);
    process.exit(1);
  }

  console.log('');
  console.log(`=== scrape-category-pilot :: ${cat.id} ===`);
  console.log(`  name            : ${cat.name}`);
  console.log(`  target_market   : ${cat.target_market}`);
  console.log(`  language        : ${cat.language}`);
  console.log(`  icp             : ${cat.icp}`);
  console.log(`  niche           : ${cat.niche}`);
  console.log(`  sub_niche       : ${cat.sub_niche ?? '(none)'}`);
  console.log(`  subscribers_min : ${cat.subscribers_min}`);
  console.log(`  subscribers_max : ${cat.subscribers_max}`);
  console.log(`  relevanceLanguage (YouTube param) : ${cat.language}`);
  console.log(`  queries (${cat.queries.length}) :`);
  for (let i = 0; i < cat.queries.length; i++) {
    console.log(`    [${i + 1}] ${cat.queries[i]}`);
  }

  const quotaEstimate = cat.queries.length * 100 + Math.ceil(cat.queries.length * 20 / 50);
  console.log('');
  console.log(`  YouTube quota estimate : ~${quotaEstimate} units`);
  console.log(
    `    (${cat.queries.length} search × 100 + ~${Math.ceil(cat.queries.length * 20 / 50)} channels.list × 1 units)`,
  );

  if (dryRun) {
    console.log('');
    console.log('  [DRY-RUN] No YouTube calls were made.');
    console.log(
      '  To run live: npm run scrape -- scrape-category --category ' +
        cat.id,
    );
    return;
  }

  // Non-dry-run = just delegate to the normal path (same as scrape-category).
  console.log('');
  console.log('  LIVE — executing queries...');
  const s = await runCategoryCli(cat);
  console.log('');
  console.log(
    `✅ ${cat.name}: ${s.queriesRun} queries, ${s.found} channels, ${s.inRange} in range, ${s.newLeads} new, ${s.skipped} skipped`,
  );
}

async function cmdScrapeCategory(args: Args): Promise<void> {
  const id = String(args.flags.category ?? '').trim();
  if (!id) {
    console.error(
      'Usage: npm run scrape -- scrape-category --category CATEGORY_ID',
    );
    process.exit(1);
  }
  const cat = getCategoryById(id);
  if (!cat) {
    console.error(`❌ Unknown category: ${id}`);
    process.exit(1);
  }
  console.log(`🗂  Category '${cat.name}' (${cat.icp}, ${cat.queries.length} queries)...`);
  const s = await runCategoryCli(cat);
  console.log('');
  console.log(
    `✅ Category '${cat.name}': ${s.queriesRun} queries, ${s.found} channels found, ${s.inRange} in range, ${s.newLeads} new, ${s.skippedInactive} inactive skipped`,
  );
}

// ---------------- scrape-icp command ----------------
async function cmdScrapeIcp(args: Args): Promise<void> {
  const icpFlag = parseIcpFlag(args.flags.icp);
  if (!icpFlag || icpFlag === null) {
    console.error(
      'Usage: npm run scrape -- scrape-icp --icp icp1|icp2|icp3',
    );
    process.exit(1);
  }
  const cats = getCategoriesByIcp(icpFlag);
  console.log(
    `⚠️  Estimated YouTube API quota: ~${cats.length * 500} units / 10000 daily`,
  );
  console.log(
    `🗂  ICP ${icpFlag.toUpperCase()} — ${cats.length} categories, ${cats.length * 5} queries total...`,
  );
  let totalNew = 0;
  let totalQueries = 0;
  for (let i = 0; i < cats.length; i++) {
    const cat = cats[i];
    const s = await runCategoryCli(cat);
    totalNew += s.newLeads;
    totalQueries += s.queriesRun;
    console.log(
      `[${i + 1}/${cats.length}] ${cat.name} — ${s.newLeads} new leads (${s.inRange}/${s.found} in range)`,
    );
  }
  console.log('');
  console.log(
    `✅ ${icpFlag.toUpperCase()} complete: ${cats.length} categories, ${totalQueries} queries, ${totalNew} new leads`,
  );
}

// ---------------- dispatcher ----------------
async function main(): Promise<void> {
  const args = parseArgs();
  switch (args.command) {
    case 'search':
      await cmdSearch(args);
      break;
    case 'import':
      await cmdImport(args);
      break;
    case 'enrich':
      await cmdEnrich(args);
      break;
    case 'classify':
      await cmdClassify(args);
      break;
    case 'verify-emails':
      await cmdVerifyEmails(args);
      break;
    case 'scrape-category':
      await cmdScrapeCategory(args);
      break;
    case 'scrape-category-pilot':
      await cmdScrapeCategoryPilot(args);
      break;
    case 'scrape-icp':
      await cmdScrapeIcp(args);
      break;
    default:
      console.error('Usage:');
      console.error(
        '  npm run scrape -- search "query" --niche NICHE [--min-subs N] [--max-subs N] [--icp icp1|icp2|icp3]',
      );
      console.error(
        '  npm run scrape -- import "URL" --niche NICHE [--icp icp1|icp2|icp3]',
      );
      console.error('  npm run scrape -- enrich [--limit N] [--apify]');
      console.error(
        '  npm run scrape -- classify [--limit N] [--force]   (uses Claude Haiku)',
      );
      console.error(
        '  npm run scrape -- verify-emails [--limit N]        (uses ZeroBounce)',
      );
      console.error(
        '  npm run scrape -- scrape-category --category CATEGORY_ID',
      );
      console.error(
        '  npm run scrape -- scrape-category-pilot --category CATEGORY_ID --dry-run',
      );
      console.error(
        '  npm run scrape -- scrape-icp --icp icp1|icp2|icp3',
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
