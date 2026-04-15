import { extractAllContacts } from './contacts';
import { assignIcp, type Icp } from './icp';
import type { UpsertLeadInput } from './db';

export interface YtSearchItem {
  id: { channelId?: string };
  snippet: { channelId?: string };
}
export interface YtSearchResponse {
  items?: YtSearchItem[];
  error?: { message: string; code: number };
}

export interface YtChannel {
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
export interface YtChannelsResponse {
  items?: YtChannel[];
  error?: { message: string; code: number };
}

export class YouTubeApiError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

async function ytFetch<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = (await res.json()) as T & { error?: { code: number; message: string } };
  if (data.error) {
    throw new YouTubeApiError(data.error.code, data.error.message);
  }
  return data;
}

export async function searchChannels(
  apiKey: string,
  query: string,
  maxResults: number = 50,
): Promise<string[]> {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(query)}&maxResults=${maxResults}&relevanceLanguage=en&key=${apiKey}`;
  const data = await ytFetch<YtSearchResponse>(url);
  const ids = new Set<string>();
  for (const item of data.items ?? []) {
    const id = item.id.channelId ?? item.snippet.channelId;
    if (id) ids.add(id);
  }
  return [...ids];
}

export async function getChannelDetails(
  apiKey: string,
  ids: string[],
): Promise<YtChannel[]> {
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

export async function resolveHandleToChannelId(
  apiKey: string,
  handle: string,
): Promise<string | null> {
  const cleanHandle = handle.startsWith('@') ? handle.slice(1) : handle;
  const url1 = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(cleanHandle)}&key=${apiKey}`;
  try {
    const r1 = await ytFetch<YtChannelsResponse>(url1);
    if (r1.items?.[0]?.id) return r1.items[0].id;
  } catch {
    // fallback
  }
  const url2 = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(cleanHandle)}&maxResults=1&key=${apiKey}`;
  const r2 = await ytFetch<YtSearchResponse>(url2);
  return r2.items?.[0]?.id.channelId ?? r2.items?.[0]?.snippet.channelId ?? null;
}

export function buildChannelUrl(channel: YtChannel): string {
  const custom = channel.snippet.customUrl;
  if (custom) {
    return custom.startsWith('@')
      ? `https://www.youtube.com/${custom}`
      : `https://www.youtube.com/@${custom}`;
  }
  return `https://www.youtube.com/channel/${channel.id}`;
}

export function channelToLead(
  channel: YtChannel,
  niche: string,
  sourceQuery: string | null,
  icpOverride?: Icp | null,
): UpsertLeadInput {
  const description =
    channel.brandingSettings?.channel?.description ?? channel.snippet.description ?? '';
  const contacts = extractAllContacts(description);
  const subs = parseInt(channel.statistics.subscriberCount ?? '0', 10) || 0;
  const icp =
    icpOverride !== undefined ? icpOverride : assignIcp(subs, niche, description);
  return {
    channel_id: channel.id,
    channel_name: channel.snippet.title,
    custom_url: channel.snippet.customUrl ?? null,
    channel_url: buildChannelUrl(channel),
    subscribers: subs,
    total_views: parseInt(channel.statistics.viewCount ?? '0', 10) || 0,
    video_count: parseInt(channel.statistics.videoCount ?? '0', 10) || 0,
    country: channel.snippet.country ?? channel.brandingSettings?.channel?.country ?? null,
    niche,
    sub_niche: null,
    source_query: sourceQuery,
    icp,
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
    scraped_at: new Date().toISOString(),
    about_page_fetched: 0,
    enriched_at: null,
    description_preview: description.slice(0, 500) || null,
    website_url: null,
    ig_bio_fetched: 0,
    website_fetched: 0,
  };
}
