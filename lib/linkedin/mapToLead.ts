import type { UpsertLeadInput } from '../db';
import { assignIcp } from '../icp';
import type { LinkedInProfile } from './harvest';
import type { ResolvedChannel } from './resolve';

// Build the leads-table row for a LinkedIn-first prospect whose YouTube channel
// was resolved. source='linkedin' + FR market; linkedin_url is the cross-flow
// dedup key. Channel facts come from the resolution; ICP is auto-assigned from
// subscribers + niche to stay consistent with the YouTube-first flow.
export function mapResolvedToLead(
  profile: LinkedInProfile,
  resolved: ResolvedChannel,
): UpsertLeadInput {
  const now = new Date().toISOString();
  const description = resolved.descriptionPreview ?? '';
  return {
    channel_id: resolved.channelId,
    channel_name: resolved.channelName,
    custom_url: resolved.customUrl,
    channel_url: resolved.channelUrl,
    subscribers: resolved.subscribers,
    total_views: resolved.totalViews,
    video_count: resolved.videoCount,
    country: resolved.country,
    niche: resolved.ytNiche,
    sub_niche: null,
    source_query: resolved.resolutionQuery,
    icp: assignIcp(resolved.subscribers, resolved.ytNiche, description),
    email: null,
    email_source: null,
    instagram_handle: null,
    instagram_url: null,
    instagram_source: null,
    linkedin_url: profile.linkedinUrl,
    all_links: null,
    status: 'new',
    notes: null,
    contacted_at: null,
    responded_at: null,
    scraped_at: now,
    about_page_fetched: 0,
    enriched_at: null,
    description_preview: description || null,
    website_url: null,
    ig_bio_fetched: 0,
    website_fetched: 0,
    target_market: 'fr',
    language: 'fr',
    last_video_published_at: resolved.lastVideoPublishedAt,
    last_video_check_at: now,
    videos_count_total: resolved.videosCountTotal,
    source: 'linkedin',
    needs_review: resolved.needsReview ? 1 : 0,
    confidence: resolved.confidence,
    linkedin_headline: profile.headline,
  };
}
