#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  db,
  getUnenrichedLeads,
  updateLeadContacts,
  upsertLead,
  type Lead,
  type UpsertLeadInput,
} from '../lib/db';
import type { InValue } from '@libsql/client';
import { extractAllContacts, extractEmails } from '../lib/contacts';

// Load .env.local manually (no external dep)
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

const API_KEY = process.env.YOUTUBE_API_KEY;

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
  if (!API_KEY || API_KEY === 'placeholder_change_me') {
    console.error('❌ YOUTUBE_API_KEY missing or not set in .env.local');
    process.exit(1);
  }
  return API_KEY;
}

// ---------------- YouTube API ----------------
interface YtSearchItem {
  id: { channelId?: string };
  snippet: { channelId?: string };
}
interface YtSearchResponse {
  items?: YtSearchItem[];
  error?: { message: string; code: number };
}

interface YtChannel {
  id: string;
  snippet: {
    title: string;
    description?: string;
    customUrl?: string;
    country?: string;
  };
  statistics: {
    viewCount?: string;
    subscriberCount?: string;
    videoCount?: string;
  };
  brandingSettings?: {
    channel?: {
      description?: string;
      country?: string;
    };
  };
}
interface YtChannelsResponse {
  items?: YtChannel[];
  error?: { message: string; code: number };
}

async function ytFetch<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = (await res.json()) as T & { error?: { code: number; message: string } };
  if (data.error) {
    if (data.error.code === 403) {
      console.error(`❌ YouTube API 403: ${data.error.message}`);
      console.error('   Likely quota exceeded or invalid API key. Stopping.');
      process.exit(1);
    }
    throw new Error(`YouTube API error ${data.error.code}: ${data.error.message}`);
  }
  return data;
}

async function searchChannels(query: string, apiKey: string): Promise<string[]> {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(query)}&maxResults=50&relevanceLanguage=en&key=${apiKey}`;
  const data = await ytFetch<YtSearchResponse>(url);
  const ids = new Set<string>();
  for (const item of data.items ?? []) {
    const id = item.id.channelId ?? item.snippet.channelId;
    if (id) ids.add(id);
  }
  return [...ids];
}

async function getChannels(ids: string[], apiKey: string): Promise<YtChannel[]> {
  if (ids.length === 0) return [];
  const out: YtChannel[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,brandingSettings&id=${batch.join(',')}&key=${apiKey}`;
    const data = await ytFetch<YtChannelsResponse>(url);
    for (const c of data.items ?? []) out.push(c);
  }
  return out;
}

async function resolveHandleToChannelId(handle: string, apiKey: string): Promise<string | null> {
  // Try forHandle first
  const cleanHandle = handle.startsWith('@') ? handle.slice(1) : handle;
  const url1 = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(cleanHandle)}&key=${apiKey}`;
  try {
    const r1 = await ytFetch<YtChannelsResponse>(url1);
    if (r1.items?.[0]?.id) return r1.items[0].id;
  } catch {
    // ignore and try fallback
  }
  // Fallback: search
  const url2 = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(cleanHandle)}&maxResults=1&key=${apiKey}`;
  const r2 = await ytFetch<YtSearchResponse>(url2);
  return r2.items?.[0]?.id.channelId ?? r2.items?.[0]?.snippet.channelId ?? null;
}

// ---------------- mapping ----------------
function buildChannelUrl(channel: YtChannel): string {
  const custom = channel.snippet.customUrl;
  if (custom) {
    return custom.startsWith('@')
      ? `https://www.youtube.com/${custom}`
      : `https://www.youtube.com/@${custom}`;
  }
  return `https://www.youtube.com/channel/${channel.id}`;
}

function channelToLead(
  channel: YtChannel,
  niche: string,
  sourceQuery: string | null,
): UpsertLeadInput {
  const description =
    channel.brandingSettings?.channel?.description ?? channel.snippet.description ?? '';
  const contacts = extractAllContacts(description);
  const now = new Date().toISOString();
  return {
    channel_id: channel.id,
    channel_name: channel.snippet.title,
    custom_url: channel.snippet.customUrl ?? null,
    channel_url: buildChannelUrl(channel),
    subscribers: parseInt(channel.statistics.subscriberCount ?? '0', 10) || 0,
    total_views: parseInt(channel.statistics.viewCount ?? '0', 10) || 0,
    video_count: parseInt(channel.statistics.videoCount ?? '0', 10) || 0,
    country: channel.snippet.country ?? channel.brandingSettings?.channel?.country ?? null,
    niche,
    sub_niche: null,
    source_query: sourceQuery,
    email: contacts.emails[0] ?? null,
    email_source: contacts.emails.length ? 'description' : null,
    instagram_handle: contacts.instagram?.handle ?? null,
    instagram_url: contacts.instagram?.url ?? null,
    instagram_source: contacts.instagram ? 'description' : null,
    linkedin_url: contacts.linkedin ?? null,
    all_links: null,
    status: 'new',
    notes: null,
    contacted_at: null,
    responded_at: null,
    scraped_at: now,
    about_page_fetched: 0,
    enriched_at: null,
    description_preview: description.slice(0, 500) || null,
  };
}

// ---------------- search command ----------------
async function cmdSearch(args: Args): Promise<void> {
  const apiKey = requireApiKey();
  const query = args.positional[0];
  const niche = String(args.flags.niche ?? '').trim();
  const minSubs = parseInt(String(args.flags['min-subs'] ?? '0'), 10) || 0;
  const maxSubs =
    parseInt(String(args.flags['max-subs'] ?? '0'), 10) || Number.POSITIVE_INFINITY;

  if (!query) {
    console.error('Usage: npm run scrape -- search "query" --niche NICHE [--min-subs N] [--max-subs N]');
    process.exit(1);
  }
  if (!niche) {
    console.error('❌ --niche is required');
    process.exit(1);
  }

  console.log(`🔎 Searching "${query}" (niche: ${niche}) ...`);
  const ids = await searchChannels(query, apiKey);
  console.log(`   Got ${ids.length} candidate channels, fetching details...`);

  const channels = await getChannels(ids, apiKey);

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
    const lead = channelToLead(ch, niche, query);
    try {
      await upsertLead(lead);
      if (wasExisting) existing++;
      else newImports++;
      if (lead.email) withEmail++;
      if (lead.instagram_handle) withInstagram++;
    } catch (err) {
      console.error(`   ⚠️ Failed to upsert ${ch.snippet.title}: ${(err as Error).message}`);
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
}

// ---------------- import command ----------------
async function cmdImport(args: Args): Promise<void> {
  const apiKey = requireApiKey();
  const url = args.positional[0];
  const niche = String(args.flags.niche ?? '').trim();

  if (!url) {
    console.error('Usage: npm run scrape -- import "URL" --niche NICHE');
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
    channelId = await resolveHandleToChannelId(handleMatch[1], apiKey);
  } else if (url.startsWith('@')) {
    channelId = await resolveHandleToChannelId(url, apiKey);
  } else if (url.startsWith('UC')) {
    channelId = url;
  }

  if (!channelId) {
    console.error(`❌ Could not resolve channel from: ${url}`);
    process.exit(1);
  }

  const channels = await getChannels([channelId], apiKey);
  if (channels.length === 0) {
    console.error(`❌ Channel not found: ${channelId}`);
    process.exit(1);
  }
  const lead = channelToLead(channels[0], niche, null);
  const result = await upsertLead(lead);
  console.log(
    `✅ Imported ${result.channel_name} (${result.subscribers.toLocaleString()} subs, niche: ${niche})`,
  );
  console.log(`   Email: ${result.email ?? '—'}`);
  console.log(`   Instagram: ${result.instagram_handle ?? '—'}`);
  console.log(`   LinkedIn: ${result.linkedin_url ?? '—'}`);
}

// ---------------- enrich command ----------------
function findAllUrls(obj: unknown): string[] {
  const urls: string[] = [];
  function walk(node: unknown): void {
    if (typeof node === 'string') {
      if (node.includes('youtube.com/redirect') && node.includes('q=')) {
        const m = node.match(/[?&]q=([^&]+)/);
        if (m) {
          try {
            urls.push(decodeURIComponent(m[1]));
          } catch {
            /* ignore */
          }
        }
      } else if (
        node.startsWith('http') &&
        !node.includes('youtube.com') &&
        !node.includes('googleapis.com') &&
        !node.includes('ggpht.com') &&
        !node.includes('googleusercontent.com')
      ) {
        urls.push(node);
      }
    } else if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      Object.values(node as Record<string, unknown>).forEach(walk);
    }
  }
  walk(obj);
  return [...new Set(urls)];
}

function collectStringsFromJson(obj: unknown, limit = 5_000_000): string {
  const parts: string[] = [];
  let size = 0;
  function walk(node: unknown): void {
    if (size > limit) return;
    if (typeof node === 'string') {
      parts.push(node);
      size += node.length;
    } else if (Array.isArray(node)) {
      for (const n of node) walk(n);
    } else if (node && typeof node === 'object') {
      for (const v of Object.values(node as Record<string, unknown>)) walk(v);
    }
  }
  walk(obj);
  return parts.join('\n');
}

async function fetchAboutPage(lead: Lead): Promise<string | null> {
  const pathSuffix = lead.custom_url
    ? lead.custom_url.startsWith('@')
      ? lead.custom_url
      : `@${lead.custom_url}`
    : `channel/${lead.channel_id}`;
  const url = `https://www.youtube.com/${pathSuffix}/about`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9',
      },
      signal: controller.signal,
    });
    if (res.status !== 200) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

interface EnrichResult {
  email: string | null;
  instagram: { handle: string; url: string } | null;
  linkedin: string | null;
  allLinks: string[];
  failed: boolean;
}

async function enrichLead(lead: Lead): Promise<EnrichResult> {
  const html = await fetchAboutPage(lead);
  if (!html) {
    return { email: null, instagram: null, linkedin: null, allLinks: [], failed: true };
  }

  let jsonObj: unknown = null;
  const m = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
  if (m) {
    try {
      jsonObj = JSON.parse(m[1]);
    } catch {
      jsonObj = null;
    }
  }

  let urls: string[] = [];
  let haystack = html;

  if (jsonObj) {
    urls = findAllUrls(jsonObj);
    haystack = collectStringsFromJson(jsonObj) + '\n' + html;
  }

  // Fallback: regex on html directly
  const igFromHtml = haystack.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]+)/gi) ?? [];
  const liFromHtml =
    haystack.match(/https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/gi) ?? [];

  const candidateUrls = new Set<string>([...urls, ...igFromHtml, ...liFromHtml]);

  let instagram: { handle: string; url: string } | null = null;
  let linkedin: string | null = null;
  const emails = new Set<string>();

  const INVALID_IG = new Set([
    'p',
    'reel',
    'reels',
    'stories',
    'explore',
    'tv',
    'accounts',
    'about',
    'directory',
    'developer',
    'legal',
    'privacy',
  ]);

  for (const u of candidateUrls) {
    if (!instagram) {
      const im = u.match(/instagram\.com\/([a-zA-Z0-9_.]+)/i);
      if (im) {
        const handle = im[1];
        if (
          handle &&
          handle.length >= 2 &&
          handle.length <= 30 &&
          !INVALID_IG.has(handle.toLowerCase())
        ) {
          instagram = { handle, url: `https://instagram.com/${handle}` };
        }
      }
    }
    if (!linkedin) {
      const lm = u.match(/linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/i);
      if (lm) linkedin = u.startsWith('http') ? u : `https://${lm[0]}`;
    }
    if (u.startsWith('mailto:')) {
      for (const e of extractEmails(u.slice(7))) emails.add(e);
    }
  }

  for (const e of extractEmails(haystack)) emails.add(e);

  return {
    email: [...emails][0] ?? null,
    instagram,
    linkedin,
    allLinks: [...candidateUrls],
    failed: false,
  };
}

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
    const label = `[${i + 1}/${leads.length}] @${lead.custom_url ?? lead.channel_name}`;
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

    // 2 second delay between fetches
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
      console.error('  npm run scrape -- search "query" --niche NICHE [--min-subs N] [--max-subs N]');
      console.error('  npm run scrape -- import "URL" --niche NICHE');
      console.error('  npm run scrape -- enrich [--limit N]');
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
