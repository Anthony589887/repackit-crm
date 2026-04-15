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
  db,
  getUnenrichedLeads,
  updateLeadContacts,
  upsertLead,
} from '../lib/db';
import type { InValue } from '@libsql/client';
import {
  channelToLead,
  getChannelDetails,
  resolveHandleToChannelId,
  searchChannels,
  YouTubeApiError,
} from '../lib/youtube';
import { enrichLead } from '../lib/enrichment';
import type { Icp } from '../lib/icp';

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
    const lead = channelToLead(ch, niche, query, icpFlag);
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
  const lead = channelToLead(channels[0], niche, null, icpFlag);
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
  const leads = await getUnenrichedLeads(limit);
  if (leads.length === 0) {
    console.log('0 leads to enrich.');
    return;
  }

  let emailFound = 0;
  let igFound = 0;
  let liFound = 0;
  let failed = 0;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const handle = lead.custom_url ?? lead.channel_name;
    const cleanHandle = handle.startsWith('@') ? handle : `@${handle}`;
    const label = `[${i + 1}/${leads.length}] ${cleanHandle}`;
    try {
      const result = await enrichLead(lead);
      if (result.failed) {
        failed++;
        console.log(`${label} — ⚠️ About page fetch failed, will retry next run`);
      } else {
        const updates: Parameters<typeof updateLeadContacts>[1] = {
          about_page_fetched: 1,
          enriched_at: new Date().toISOString(),
          all_links: result.allLinks.length ? JSON.stringify(result.allLinks) : null,
        };
        if (!lead.email && result.email) {
          updates.email = result.email;
          updates.email_source = 'about_page';
          emailFound++;
        }
        if (!lead.instagram_handle && result.instagram) {
          updates.instagram_handle = result.instagram.handle;
          updates.instagram_url = result.instagram.url;
          updates.instagram_source = 'about_page';
          igFound++;
        }
        if (!lead.linkedin_url && result.linkedin) {
          updates.linkedin_url = result.linkedin;
          liFound++;
        }
        await updateLeadContacts(lead.id, updates);
        const emailMark = result.email ? `✅ email: ${result.email}` : '❌ email';
        const igMark = result.instagram ? `✅ IG: @${result.instagram.handle}` : '❌ IG';
        const liMark = result.linkedin ? '✅ LinkedIn' : '❌ LinkedIn';
        console.log(`${label} — ${emailMark}, ${igMark}, ${liMark}`);
      }
    } catch (err) {
      failed++;
      console.log(`${label} — ⚠️ error: ${(err as Error).message}`);
    }

    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  console.log('');
  console.log('✅ Enrichment complete');
  console.log(`Processed: ${leads.length}`);
  console.log(`Email found: ${emailFound}`);
  console.log(`Instagram found: ${igFound}`);
  console.log(`LinkedIn found: ${liFound}`);
  console.log(`Failed (will retry): ${failed}`);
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
    default:
      console.error('Usage:');
      console.error(
        '  npm run scrape -- search "query" --niche NICHE [--min-subs N] [--max-subs N] [--icp icp1|icp2|icp3]',
      );
      console.error(
        '  npm run scrape -- import "URL" --niche NICHE [--icp icp1|icp2|icp3]',
      );
      console.error('  npm run scrape -- enrich [--limit N]');
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
