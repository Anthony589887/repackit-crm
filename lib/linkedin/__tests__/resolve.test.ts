import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  resolveYoutubeChannel,
  parseYoutubeUrl,
  mapNicheToSlug,
  type ResolveDeps,
  type ResolveResult,
  type ResolvedChannel,
} from '../resolve';
import type { YtChannel } from '../../youtube';
import type { YoutubeExtraction } from '../extractYoutube';
import type { LinkedInProfile } from '../harvest';

const RECENT = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();

const profile: LinkedInProfile = {
  linkedinUrl: 'https://www.linkedin.com/in/test',
  firstName: 'Test',
  lastName: 'Person',
  headline: null,
  about: null,
  experiences: [],
};

function ex(over: Partial<YoutubeExtraction>): YoutubeExtraction {
  return {
    hasChannel: true,
    channelName: null,
    channelUrl: null,
    niche: null,
    sizeHints: null,
    searchQuery: null,
    ...over,
  };
}

function mockChannel(
  over: Partial<{
    id: string;
    title: string;
    description: string;
    customUrl: string;
    country: string;
    subscriberCount: string;
    viewCount: string;
    videoCount: string;
  }> = {},
): YtChannel {
  return {
    id: over.id ?? 'UCdefault',
    snippet: {
      title: over.title ?? 'Default Channel',
      description: over.description ?? '',
      customUrl: over.customUrl,
      country: over.country,
    },
    statistics: {
      subscriberCount: over.subscriberCount ?? '5000',
      viewCount: over.viewCount ?? '100000',
      videoCount: over.videoCount ?? '50',
    },
  };
}

function deps(over: Partial<ResolveDeps> = {}): ResolveDeps {
  return {
    resolveHandleToChannelId: async () => null,
    getChannelDetails: async () => [],
    fetchLastVideoDate: async () => ({ publishedAt: null, videoCount: null }),
    searchChannels: async () => [],
    ...over,
  };
}

function assertFound(r: ResolveResult): ResolvedChannel {
  assert.equal(r.found, true);
  return r as ResolvedChannel;
}

// ---------- parseYoutubeUrl ----------

test('parseYoutubeUrl recognizes channel / handle / custom / user / unknown', () => {
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/channel/UCabc_123'), {
    kind: 'channel',
    value: 'UCabc_123',
  });
  assert.deepEqual(parseYoutubeUrl('https://youtube.com/@lea-cuisine'), {
    kind: 'handle',
    value: 'lea-cuisine',
  });
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/c/FauxCreateur'), {
    kind: 'custom',
    value: 'FauxCreateur',
  });
  assert.deepEqual(parseYoutubeUrl('https://www.youtube.com/user/LegacyName'), {
    kind: 'user',
    value: 'LegacyName',
  });
  assert.equal(parseYoutubeUrl('https://example.com/foo').kind, 'unknown');
});

test('mapNicheToSlug maps known topics, else unknown', () => {
  assert.equal(mapNicheToSlug('Investissement locatif et immobilier'), 'immobilier');
  assert.equal(mapNicheToSlug('Ma vie au quotidien'), 'unknown');
});

// ---------- resolveYoutubeChannel ----------

test('direct /channel/ URL → confidence 100, no review, no search call', async () => {
  let searchCalls = 0;
  const r = await resolveYoutubeChannel(
    ex({ channelUrl: 'https://www.youtube.com/channel/UC123abc', niche: 'tech' }),
    profile,
    'k',
    deps({
      searchChannels: async () => {
        searchCalls++;
        return [];
      },
      getChannelDetails: async () => [
        mockChannel({ id: 'UC123abc', title: 'Tech', subscriberCount: '8000' }),
      ],
      fetchLastVideoDate: async () => ({ publishedAt: RECENT, videoCount: 30 }),
    }),
  );
  const c = assertFound(r);
  assert.equal(c.channelId, 'UC123abc');
  assert.equal(c.confidence, 100);
  assert.equal(c.needsReview, false);
  assert.equal(c.resolutionMethod, 'channel_url');
  assert.equal(c.searchListCalls, 0);
  assert.equal(searchCalls, 0);
  assert.equal(c.size, 'micro');
  assert.equal(c.activityStatus, 'active');
});

test('/@handle URL → resolved via resolveHandleToChannelId, confidence 100', async () => {
  const r = await resolveYoutubeChannel(
    ex({ channelUrl: 'https://www.youtube.com/@lea-cuisine' }),
    profile,
    'k',
    deps({
      resolveHandleToChannelId: async (_k, h) => (h === 'lea-cuisine' ? 'UClea' : null),
      getChannelDetails: async () => [mockChannel({ id: 'UClea', title: 'Cuisine' })],
    }),
  );
  const c = assertFound(r);
  assert.equal(c.channelId, 'UClea');
  assert.equal(c.confidence, 100);
  assert.equal(c.resolutionMethod, 'handle');
  assert.equal(c.searchListCalls, 0);
});

test('legacy /c/ URL resolves via search (1 quota call), method legacy_url', async () => {
  let searchCalls = 0;
  const r = await resolveYoutubeChannel(
    ex({ channelUrl: 'https://www.youtube.com/c/FauxCreateur', niche: 'cuisine' }),
    profile,
    'k',
    deps({
      searchChannels: async () => {
        searchCalls++;
        return ['UCleg'];
      },
      getChannelDetails: async () => [
        mockChannel({ id: 'UCleg', title: 'Faux Createur', description: 'recettes de cuisine' }),
      ],
    }),
  );
  const c = assertFound(r);
  assert.equal(c.resolutionMethod, 'legacy_url');
  assert.equal(c.searchListCalls, 1);
  assert.equal(searchCalls, 1);
});

test('channel name, single coherent candidate → confidence 80, no review', async () => {
  const r = await resolveYoutubeChannel(
    ex({ channelName: 'TECHNOVA', niche: 'tech', searchQuery: 'TECHNOVA' }),
    profile,
    'k',
    deps({
      searchChannels: async () => ['UCnova'],
      getChannelDetails: async () => [
        mockChannel({
          id: 'UCnova',
          title: 'TECHNOVA',
          description: 'tutoriels tech et programmation',
          subscriberCount: '25000',
        }),
      ],
    }),
  );
  const c = assertFound(r);
  assert.equal(c.confidence, 80);
  assert.equal(c.needsReview, false);
  assert.equal(c.resolutionMethod, 'name_search');
  assert.equal(c.size, 'mid');
});

test('channel name with niche mismatch → kept at confidence 30 + review (anchored, not rejected)', async () => {
  const r = await resolveYoutubeChannel(
    ex({ channelName: 'TECHNOVA', niche: 'tech', searchQuery: 'TECHNOVA' }),
    profile,
    'k',
    deps({
      searchChannels: async () => ['UCx'],
      getChannelDetails: async () => [
        mockChannel({ id: 'UCx', title: 'Cuisine Plus', description: 'recettes faciles' }),
      ],
    }),
  );
  const c = assertFound(r);
  assert.equal(c.confidence, 30);
  assert.equal(c.needsReview, true);
});

test('search query, single coherent candidate → confidence 60 + review', async () => {
  const r = await resolveYoutubeChannel(
    ex({ niche: 'cybersécurité', searchQuery: 'Theo Lefevre cybersécurité' }),
    profile,
    'k',
    deps({
      searchChannels: async () => ['UCsec'],
      getChannelDetails: async () => [
        mockChannel({
          id: 'UCsec',
          title: 'Securite Info',
          description: 'tout sur la cybersécurité et la securite informatique',
        }),
      ],
    }),
  );
  const c = assertFound(r);
  assert.equal(c.confidence, 60);
  assert.equal(c.needsReview, true);
  assert.equal(c.resolutionMethod, 'query_search');
  assert.equal(c.searchListCalls, 1);
});

test('search query, multiple candidates → top taken, confidence 50 + review', async () => {
  const r = await resolveYoutubeChannel(
    ex({ niche: 'cybersécurité', searchQuery: 'Theo cybersécurité' }),
    profile,
    'k',
    deps({
      searchChannels: async () => ['UC1', 'UC2', 'UC3'],
      getChannelDetails: async (_k, ids) => {
        assert.deepEqual(ids, ['UC1']);
        return [mockChannel({ id: 'UC1', description: 'chaine cybersécurité' })];
      },
    }),
  );
  const c = assertFound(r);
  assert.equal(c.channelId, 'UC1');
  assert.equal(c.confidence, 50);
  assert.equal(c.needsReview, true);
});

test('search query with niche mismatch → rejected (found:false, niche_mismatch)', async () => {
  const r = await resolveYoutubeChannel(
    ex({ niche: 'cybersécurité', searchQuery: 'Theo cybersécurité' }),
    profile,
    'k',
    deps({
      searchChannels: async () => ['UCwrong'],
      getChannelDetails: async () => [
        mockChannel({
          id: 'UCwrong',
          title: 'Recettes de cuisine',
          description: 'cuisine et patisserie maison',
        }),
      ],
    }),
  );
  assert.equal(r.found, false);
  if (!r.found) assert.equal(r.reason, 'niche_mismatch');
  assert.equal(r.searchListCalls, 1);
});

test('hasChannel:false → found:false (no_channel), no calls', async () => {
  let calls = 0;
  const r = await resolveYoutubeChannel(
    ex({ hasChannel: false }),
    profile,
    'k',
    deps({
      searchChannels: async () => {
        calls++;
        return [];
      },
    }),
  );
  assert.equal(r.found, false);
  if (!r.found) assert.equal(r.reason, 'no_channel');
  assert.equal(calls, 0);
});

test('search returns no candidates → found:false (unresolved)', async () => {
  const r = await resolveYoutubeChannel(
    ex({ searchQuery: 'nobody here' }),
    profile,
    'k',
    deps({ searchChannels: async () => [] }),
  );
  assert.equal(r.found, false);
  if (!r.found) assert.equal(r.reason, 'unresolved');
});

test('niche slug is mapped from the channel text, else unknown', async () => {
  const r = await resolveYoutubeChannel(
    ex({ channelUrl: 'https://www.youtube.com/channel/UCimmo' }),
    profile,
    'k',
    deps({
      getChannelDetails: async () => [
        mockChannel({
          id: 'UCimmo',
          title: 'Invest Immo',
          description: 'investissement locatif et immobilier',
        }),
      ],
    }),
  );
  assert.equal(assertFound(r).ytNiche, 'immobilier');
});
