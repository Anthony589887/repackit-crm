import { extractAllContacts } from './contacts';
import { assignIcp, type Icp } from './icp';
import type { UpsertLeadInput } from './db';
import {
  inferLanguageFromMarket,
  inferMarketFromCountry,
  type Language,
  type TargetMarket,
} from './markets';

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
  relevanceLanguage: string = 'en',
): Promise<string[]> {
  // YouTube's `relevanceLanguage` is an ISO 639-1 code and biases (not
  // filters) results toward that language — we use it to steer FR queries
  // toward French-speaking creators.
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(query)}&maxResults=${maxResults}&relevanceLanguage=${encodeURIComponent(relevanceLanguage)}&key=${apiKey}`;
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

// ---- Activity tracking (Chantier 2.6) ---------------------------------
// Fetches the `publishedAt` of the channel's most recent upload. Returns
// null for deleted/empty channels or on any API error (caller can log).
//
// Quota cost: 2 units per call (1× channels.list + 1× playlistItems.list).
// We go through the contentDetails lookup rather than relying on the
// UC→UU prefix convention so we stay on documented API surface.

export interface LastVideoInfo {
  publishedAt: string | null;
  videoCount: number | null;
}

interface YtChannelContentDetailsResponse {
  items?: Array<{
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
    statistics?: { videoCount?: string };
  }>;
  error?: { message: string; code: number };
}

interface YtPlaylistItemsResponse {
  items?: Array<{
    snippet?: { publishedAt?: string };
  }>;
  error?: { message: string; code: number };
}

export async function fetchLastVideoDate(
  apiKey: string,
  channelId: string,
): Promise<LastVideoInfo> {
  // 1/2 — resolve the uploads playlist + videoCount.
  const chUrl = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails,statistics&id=${encodeURIComponent(channelId)}&key=${apiKey}`;
  let uploads: string | null = null;
  let videoCount: number | null = null;
  try {
    const data = await ytFetch<YtChannelContentDetailsResponse>(chUrl);
    const item = data.items?.[0];
    uploads = item?.contentDetails?.relatedPlaylists?.uploads ?? null;
    const vc = item?.statistics?.videoCount;
    videoCount = vc !== undefined ? parseInt(vc, 10) : null;
  } catch {
    return { publishedAt: null, videoCount: null };
  }
  if (!uploads) return { publishedAt: null, videoCount };

  // 2/2 — newest item in the uploads playlist.
  const plUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=1&playlistId=${encodeURIComponent(uploads)}&key=${apiKey}`;
  try {
    const data = await ytFetch<YtPlaylistItemsResponse>(plUrl);
    const publishedAt = data.items?.[0]?.snippet?.publishedAt ?? null;
    return { publishedAt, videoCount };
  } catch {
    return { publishedAt: null, videoCount };
  }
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

export interface ChannelToLeadOverrides {
  targetMarket?: TargetMarket;
  language?: Language;
  subNiche?: string | null;
}

// Now async — fetches last_video_published_at + videos_count_total from
// YouTube. Adds ~400ms + 2 quota units per call. If `apiKey` is null, the
// activity fetch is skipped (used by tests or DB-only code paths).
export async function channelToLead(
  channel: YtChannel,
  niche: string,
  sourceQuery: string | null,
  icpOverride: Icp | null | undefined,
  marketOverrides: ChannelToLeadOverrides | undefined,
  apiKey: string | null,
): Promise<UpsertLeadInput> {
  const description =
    channel.brandingSettings?.channel?.description ?? channel.snippet.description ?? '';
  const contacts = extractAllContacts(description);
  const subs = parseInt(channel.statistics.subscriberCount ?? '0', 10) || 0;
  const videoCountFromSearch = parseInt(channel.statistics.videoCount ?? '0', 10) || 0;
  const icp =
    icpOverride !== undefined ? icpOverride : assignIcp(subs, niche, description);
  const country =
    channel.snippet.country ?? channel.brandingSettings?.channel?.country ?? null;
  const target_market: TargetMarket =
    marketOverrides?.targetMarket ?? inferMarketFromCountry(country);
  const language: Language =
    marketOverrides?.language ?? inferLanguageFromMarket(target_market);

  // Activity fetch is best-effort. An empty/missing result just leaves the
  // column NULL — the lead is still inserted, the scraper decides whether
  // to apply the inactive filter separately.
  let last_video_published_at: string | null = null;
  let videos_count_total: number | null = videoCountFromSearch || null;
  let last_video_check_at: string | null = null;
  if (apiKey) {
    try {
      const info = await fetchLastVideoDate(apiKey, channel.id);
      last_video_published_at = info.publishedAt;
      last_video_check_at = new Date().toISOString();
      if (info.videoCount !== null) videos_count_total = info.videoCount;
    } catch {
      // swallow — leave fields null
    }
  }

  return {
    channel_id: channel.id,
    channel_name: channel.snippet.title,
    custom_url: channel.snippet.customUrl ?? null,
    channel_url: buildChannelUrl(channel),
    subscribers: subs,
    total_views: parseInt(channel.statistics.viewCount ?? '0', 10) || 0,
    video_count: videoCountFromSearch,
    country,
    niche,
    sub_niche: marketOverrides?.subNiche ?? null,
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
    target_market,
    language,
    last_video_published_at,
    last_video_check_at,
    videos_count_total,
  };
}
