import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  enrichProfilesChunk,
  computeNotScraped,
  type ChunkDeps,
} from '../import';
import type { LinkedInProfile } from '../harvest';
import type { YoutubeExtraction } from '../extractYoutube';
import type { ResolveResult, ResolvedChannel } from '../resolve';
import type { Lead, UpsertLeadInput } from '../../db';

function profile(url = 'https://www.linkedin.com/in/a', over: Partial<LinkedInProfile> = {}): LinkedInProfile {
  return {
    linkedinUrl: url,
    firstName: 'A',
    lastName: 'B',
    headline: null,
    about: null,
    experiences: [],
    ...over,
  };
}

const EXTRACTION: YoutubeExtraction = {
  hasChannel: true,
  channelName: 'CH',
  channelUrl: null,
  niche: 'tech',
  sizeHints: null,
  searchQuery: 'CH',
};

function resolvedFound(over: Partial<ResolvedChannel> = {}): ResolvedChannel {
  return {
    found: true,
    channelId: 'UC1',
    channelUrl: 'https://www.youtube.com/channel/UC1',
    channelName: 'CH',
    customUrl: null,
    subscribers: 1000,
    totalViews: 0,
    videoCount: 0,
    country: 'FR',
    descriptionPreview: null,
    ytNiche: 'formation',
    size: 'micro',
    activityStatus: 'active',
    lastVideoPublishedAt: null,
    videosCountTotal: null,
    confidence: 100,
    needsReview: false,
    resolutionMethod: 'channel_url',
    resolutionQuery: null,
    searchListCalls: 0,
    ...over,
  };
}

function deps(over: Partial<ChunkDeps> = {}): ChunkDeps {
  return {
    extractYoutube: async () => EXTRACTION,
    resolveChannel: async () => resolvedFound(),
    findLeadByLinkedin: async () => null,
    upsertLead: async () => ({}) as Lead,
    ...over,
  };
}

test('high-confidence channel → inserted, upsert receives source=linkedin', async () => {
  let upserted: UpsertLeadInput | null = null;
  const r = await enrichProfilesChunk(
    [profile()],
    deps({
      resolveChannel: async () => resolvedFound({ confidence: 100, needsReview: false }),
      upsertLead: async (input) => {
        upserted = input;
        return {} as Lead;
      },
    }),
  );
  assert.equal(r.inserted, 1);
  assert.equal(r.needsReview, 0);
  assert.equal(r.noChannel.length, 0);
  assert.ok(upserted);
  assert.equal((upserted as UpsertLeadInput).source, 'linkedin');
});

test('low-confidence channel → inserted AND counted as needsReview', async () => {
  const r = await enrichProfilesChunk(
    [profile()],
    deps({ resolveChannel: async () => resolvedFound({ confidence: 50, needsReview: true }) }),
  );
  assert.equal(r.inserted, 1);
  assert.equal(r.needsReview, 1);
});

test('no channel → noChannel entry, no upsert', async () => {
  let upsertCalls = 0;
  const r = await enrichProfilesChunk(
    [profile('https://www.linkedin.com/in/nochan')],
    deps({
      resolveChannel: async () => ({ found: false, reason: 'unresolved', searchListCalls: 1 }) as ResolveResult,
      upsertLead: async () => {
        upsertCalls++;
        return {} as Lead;
      },
    }),
  );
  assert.equal(r.inserted, 0);
  assert.equal(r.noChannel.length, 1);
  assert.equal(r.noChannel[0].linkedinUrl, 'https://www.linkedin.com/in/nochan');
  assert.equal(upsertCalls, 0);
  assert.equal(r.searchListCalls, 1);
});

test('dedup: existing linkedin_url is skipped before paid calls', async () => {
  let extractCalls = 0;
  let upsertCalls = 0;
  const r = await enrichProfilesChunk(
    [profile()],
    deps({
      findLeadByLinkedin: async () => ({ id: 7 }) as Lead,
      extractYoutube: async () => {
        extractCalls++;
        return EXTRACTION;
      },
      upsertLead: async () => {
        upsertCalls++;
        return {} as Lead;
      },
    }),
  );
  assert.equal(r.alreadyExisted, 1);
  assert.equal(r.inserted, 0);
  assert.equal(extractCalls, 0, 'extract must be skipped for an existing lead');
  assert.equal(upsertCalls, 0);
});

test('a failing profile is swallowed and the loop continues', async () => {
  const r = await enrichProfilesChunk(
    [profile('https://www.linkedin.com/in/u1'), profile('https://www.linkedin.com/in/u2')],
    deps({
      extractYoutube: async (p) => {
        if (p.linkedinUrl.endsWith('u1')) throw new Error('boom');
        return EXTRACTION;
      },
    }),
  );
  assert.equal(r.processed, 2);
  assert.equal(r.errors, 1);
  assert.equal(r.inserted, 1);
});

test('searchListCalls accumulate across the chunk', async () => {
  const r = await enrichProfilesChunk(
    [profile('https://www.linkedin.com/in/u1'), profile('https://www.linkedin.com/in/u2')],
    deps({ resolveChannel: async () => resolvedFound({ searchListCalls: 1 }) }),
  );
  assert.equal(r.inserted, 2);
  assert.equal(r.searchListCalls, 2);
});

test('computeNotScraped = submitted - scraped, clamped at 0', () => {
  assert.equal(computeNotScraped(10, 7), 3);
  assert.equal(computeNotScraped(5, 5), 0);
  assert.equal(computeNotScraped(5, 8), 0);
});
