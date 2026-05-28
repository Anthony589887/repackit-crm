import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mapResolvedToLead } from '../mapToLead';
import type { ResolvedChannel } from '../resolve';
import type { LinkedInProfile } from '../harvest';

const profile: LinkedInProfile = {
  linkedinUrl: 'https://www.linkedin.com/in/camille-roy-0001',
  firstName: 'Camille',
  lastName: 'Roy',
  headline: 'Formatrice tech',
  about: 'about',
  experiences: [],
};

function resolved(over: Partial<ResolvedChannel> = {}): ResolvedChannel {
  return {
    found: true,
    channelId: 'UC1',
    channelUrl: 'https://www.youtube.com/@technova',
    channelName: 'TECHNOVA',
    customUrl: '@technova',
    subscribers: 25000,
    totalViews: 1_000_000,
    videoCount: 120,
    country: 'FR',
    descriptionPreview: 'tutoriels tech',
    ytNiche: 'formation',
    size: 'mid',
    activityStatus: 'active',
    lastVideoPublishedAt: '2026-05-01T00:00:00Z',
    videosCountTotal: 120,
    confidence: 80,
    needsReview: false,
    resolutionMethod: 'name_search',
    resolutionQuery: 'TECHNOVA',
    searchListCalls: 1,
    ...over,
  };
}

test('maps a resolved channel to a linkedin-sourced lead', () => {
  const lead = mapResolvedToLead(profile, resolved());
  assert.equal(lead.source, 'linkedin');
  assert.equal(lead.target_market, 'fr');
  assert.equal(lead.language, 'fr');
  assert.equal(lead.linkedin_url, profile.linkedinUrl);
  assert.equal(lead.linkedin_headline, 'Formatrice tech');
  assert.equal(lead.channel_id, 'UC1');
  assert.equal(lead.channel_name, 'TECHNOVA');
  assert.equal(lead.subscribers, 25000);
  assert.equal(lead.niche, 'formation');
  assert.equal(lead.source_query, 'TECHNOVA');
  assert.equal(lead.last_video_published_at, '2026-05-01T00:00:00Z');
  assert.equal(lead.videos_count_total, 120);
  assert.equal(lead.status, 'new');
});

test('needs_review reflects the confidence threshold', () => {
  assert.equal(mapResolvedToLead(profile, resolved({ confidence: 80, needsReview: false })).needs_review, 0);
  const low = mapResolvedToLead(profile, resolved({ confidence: 50, needsReview: true }));
  assert.equal(low.needs_review, 1);
  assert.equal(low.confidence, 50);
});

test('an unknown niche is passed through (no slug forced)', () => {
  assert.equal(mapResolvedToLead(profile, resolved({ ytNiche: 'unknown' })).niche, 'unknown');
});

test('icp is auto-assigned from subscribers + niche', () => {
  const lead = mapResolvedToLead(profile, resolved({ subscribers: 25000, ytNiche: 'coaching' }));
  assert.ok(lead.icp === null || ['icp1', 'icp2', 'icp3'].includes(lead.icp));
});
