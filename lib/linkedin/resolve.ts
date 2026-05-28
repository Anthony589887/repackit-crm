import {
  resolveHandleToChannelId as ytResolveHandleToChannelId,
  getChannelDetails as ytGetChannelDetails,
  fetchLastVideoDate as ytFetchLastVideoDate,
  searchChannels as ytSearchChannels,
  buildChannelUrl,
  type YtChannel,
  type LastVideoInfo,
} from '../youtube';
import { getActivityStatus, type ActivityStatus } from '../activity';
import { getChannelSize, type ChannelSize } from '../size';
import type { YoutubeExtraction } from './extractYoutube';
import type { LinkedInProfile } from './harvest';

// YouTube calls are injected so the resolution/scoring logic is testable
// without real API calls (and without burning quota).
export interface ResolveDeps {
  resolveHandleToChannelId: (apiKey: string, handle: string) => Promise<string | null>;
  getChannelDetails: (apiKey: string, ids: string[]) => Promise<YtChannel[]>;
  fetchLastVideoDate: (apiKey: string, channelId: string) => Promise<LastVideoInfo>;
  searchChannels: (
    apiKey: string,
    query: string,
    maxResults?: number,
    relevanceLanguage?: string,
  ) => Promise<string[]>;
}

const defaultDeps: ResolveDeps = {
  resolveHandleToChannelId: ytResolveHandleToChannelId,
  getChannelDetails: ytGetChannelDetails,
  fetchLastVideoDate: ytFetchLastVideoDate,
  searchChannels: ytSearchChannels,
};

export type ResolutionMethod =
  | 'channel_url'
  | 'handle'
  | 'legacy_url'
  | 'name_search'
  | 'query_search';

export interface ResolvedChannel {
  found: true;
  channelId: string;
  channelUrl: string;
  channelName: string;
  customUrl: string | null;
  subscribers: number;
  totalViews: number;
  videoCount: number;
  country: string | null;
  descriptionPreview: string | null;
  ytNiche: string;
  size: ChannelSize;
  activityStatus: ActivityStatus;
  lastVideoPublishedAt: string | null;
  videosCountTotal: number | null;
  confidence: number;
  needsReview: boolean;
  resolutionMethod: ResolutionMethod;
  resolutionQuery: string | null;
  searchListCalls: number;
}

export interface UnresolvedChannel {
  found: false;
  reason: 'no_channel' | 'unresolved' | 'niche_mismatch';
  searchListCalls: number;
}

export type ResolveResult = ResolvedChannel | UnresolvedChannel;

const CONFIDENCE = {
  DIRECT: 100, // explicit /channel or /@handle URL, resolved directly
  ANCHOR_SINGLE: 80, // explicit name / legacy URL slug, single candidate
  ANCHOR_MULTI: 60, // explicit name / legacy URL slug, several candidates
  QUERY_SINGLE: 60, // niche search query, single candidate
  QUERY_MULTI: 50, // niche search query, several candidates
  MISMATCH: 30, // anchored match but channel topic contradicts the LinkedIn niche
} as const;

const REVIEW_THRESHOLD = 70;

interface ParsedUrl {
  kind: 'channel' | 'handle' | 'custom' | 'user' | 'unknown';
  value: string;
}

export function parseYoutubeUrl(url: string): ParsedUrl {
  const channel = url.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/i);
  if (channel) return { kind: 'channel', value: channel[1] };
  const handle = url.match(/youtube\.com\/@([A-Za-z0-9_.-]+)/i);
  if (handle) return { kind: 'handle', value: handle[1] };
  const custom = url.match(/youtube\.com\/c\/([A-Za-z0-9_%-]+)/i);
  if (custom) return { kind: 'custom', value: custom[1] };
  const user = url.match(/youtube\.com\/user\/([A-Za-z0-9_-]+)/i);
  if (user) return { kind: 'user', value: user[1] };
  return { kind: 'unknown', value: url };
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
}

// Crude keyword coherence between the niche Sonnet deduced from the LinkedIn
// profile and the resolved channel's own text. The point is to catch search
// false positives (a channel that merely shares a name/keyword but is about a
// different topic). 'unknown' when we can't compare — never penalize for that.
export function nicheCoherence(
  sonnetNiche: string | null,
  channelText: string,
): 'match' | 'mismatch' | 'unknown' {
  if (!sonnetNiche) return 'unknown';
  const tokens = normalizeText(sonnetNiche)
    .split(/\s+/)
    .filter((t) => t.length >= 4);
  if (tokens.length === 0) return 'unknown';
  const text = normalizeText(channelText);
  return tokens.some((t) => text.includes(t)) ? 'match' : 'mismatch';
}

// Tolerant: map the channel's own text to a known niche slug, else 'unknown'.
// We deliberately do NOT force a slug — an honest 'unknown' beats a wrong one.
const NICHE_KEYWORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['immobilier', ['immobilier', 'locatif', 'lmnp', 'airbnb', 'rentier']],
  ['finance', ['finance', 'bourse', 'trading', 'crypto', 'investir', 'investissement', 'patrimoine', 'epargne']],
  ['ecommerce', ['ecommerce', 'dropshipping', 'shopify', 'amazon fba', 'boutique en ligne']],
  ['marketing', ['marketing', 'copywriting', 'acquisition', 'tunnel de vente', 'publicite']],
  ['saas', ['saas', 'startup', 'indie hacker', 'no code', 'logiciel']],
  ['consulting', ['consultant', 'consulting', 'conseil']],
  ['coaching', ['coach', 'coaching', 'mindset', 'developpement personnel']],
  ['formation', ['formation', 'formateur', 'apprendre', 'cours en ligne', 'infopreneur']],
  ['sante-bien-etre', ['nutrition', 'naturopathe', 'fitness', 'musculation', 'yoga', 'bien etre', 'sante']],
  ['freelance', ['freelance', 'independant', 'auto entrepreneur', 'micro entreprise']],
];

export function mapNicheToSlug(text: string): string {
  const t = normalizeText(text);
  for (const [slug, kws] of NICHE_KEYWORDS) {
    if (kws.some((k) => t.includes(normalizeText(k)))) return slug;
  }
  return 'unknown';
}

export async function resolveYoutubeChannel(
  extraction: YoutubeExtraction,
  profile: LinkedInProfile,
  apiKey: string,
  deps: ResolveDeps = defaultDeps,
): Promise<ResolveResult> {
  if (!extraction.hasChannel) {
    return { found: false, reason: 'no_channel', searchListCalls: 0 };
  }

  // Sonnet normally builds searchQuery itself; fall back to "name + niche" if
  // it asserted a channel but gave no usable query.
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
  const effectiveSearchQuery =
    extraction.searchQuery ??
    (extraction.niche && fullName ? `${fullName} ${extraction.niche}` : null);

  let channelId: string | null = null;
  let method: ResolutionMethod = 'query_search';
  let candidateCount = 1;
  let resolutionQuery: string | null = null;
  let searchListCalls = 0;

  // 1. Explicit URL — cheapest, most trustworthy.
  if (extraction.channelUrl) {
    const parsed = parseYoutubeUrl(extraction.channelUrl);
    if (parsed.kind === 'channel') {
      channelId = parsed.value;
      method = 'channel_url';
    } else if (parsed.kind === 'handle') {
      channelId = await deps.resolveHandleToChannelId(apiKey, parsed.value);
      if (channelId) method = 'handle';
    } else if (parsed.kind === 'custom' || parsed.kind === 'user') {
      // Legacy /c/ and /user/ URLs only resolve via search (100 quota units).
      resolutionQuery = parsed.value;
      const ids = await deps.searchChannels(apiKey, parsed.value, 5, 'fr');
      searchListCalls++;
      candidateCount = ids.length;
      channelId = ids[0] ?? null;
      if (channelId) method = 'legacy_url';
    }
  }

  // 2. Explicit channel name (no usable URL) — search by name.
  if (!channelId && extraction.channelName) {
    resolutionQuery = extraction.channelName;
    const ids = await deps.searchChannels(apiKey, extraction.channelName, 5, 'fr');
    searchListCalls++;
    candidateCount = ids.length;
    channelId = ids[0] ?? null;
    if (channelId) method = 'name_search';
  }

  // 3. Niche search query — weakest signal, last resort.
  if (!channelId && effectiveSearchQuery) {
    resolutionQuery = effectiveSearchQuery;
    const ids = await deps.searchChannels(apiKey, effectiveSearchQuery, 5, 'fr');
    searchListCalls++;
    candidateCount = ids.length;
    channelId = ids[0] ?? null;
    if (channelId) method = 'query_search';
  }

  if (!channelId) return { found: false, reason: 'unresolved', searchListCalls };

  const channels = await deps.getChannelDetails(apiKey, [channelId]);
  const channel = channels[0];
  if (!channel) return { found: false, reason: 'unresolved', searchListCalls };

  const last = await deps.fetchLastVideoDate(apiKey, channelId);

  const subscribers = parseInt(channel.statistics.subscriberCount ?? '0', 10) || 0;
  const totalViews = parseInt(channel.statistics.viewCount ?? '0', 10) || 0;
  const videoCount = parseInt(channel.statistics.videoCount ?? '0', 10) || 0;
  const description =
    channel.brandingSettings?.channel?.description ?? channel.snippet.description ?? '';
  const country =
    channel.snippet.country ?? channel.brandingSettings?.channel?.country ?? null;
  const channelText = `${channel.snippet.title} ${description}`;

  const isDirect = method === 'channel_url' || method === 'handle';
  const isQuery = method === 'query_search';

  let confidence: number;
  if (isDirect) {
    confidence = CONFIDENCE.DIRECT;
  } else {
    const coherence = nicheCoherence(extraction.niche, channelText);
    if (coherence === 'mismatch') {
      // A niche-only query that returns an off-topic channel is almost
      // certainly the wrong creator — reject rather than store a false match.
      if (isQuery) {
        return { found: false, reason: 'niche_mismatch', searchListCalls };
      }
      // Anchored by an explicit name/URL but the topic differs: keep it, but
      // flag hard for human review.
      confidence = CONFIDENCE.MISMATCH;
    } else if (isQuery) {
      confidence = candidateCount > 1 ? CONFIDENCE.QUERY_MULTI : CONFIDENCE.QUERY_SINGLE;
    } else {
      confidence = candidateCount > 1 ? CONFIDENCE.ANCHOR_MULTI : CONFIDENCE.ANCHOR_SINGLE;
    }
  }

  return {
    found: true,
    channelId,
    channelUrl: buildChannelUrl(channel),
    channelName: channel.snippet.title,
    customUrl: channel.snippet.customUrl ?? null,
    subscribers,
    totalViews,
    videoCount,
    country,
    descriptionPreview: description.slice(0, 500) || null,
    ytNiche: mapNicheToSlug(channelText),
    size: getChannelSize(subscribers),
    activityStatus: getActivityStatus(last.publishedAt),
    lastVideoPublishedAt: last.publishedAt,
    videosCountTotal: last.videoCount,
    confidence,
    needsReview: confidence < REVIEW_THRESHOLD,
    resolutionMethod: method,
    resolutionQuery,
    searchListCalls,
  };
}
