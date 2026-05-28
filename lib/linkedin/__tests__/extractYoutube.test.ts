import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  parseSonnetExtraction,
  extractYoutubeFromLinkedin,
} from '../extractYoutube';
import type { LinkedInProfile } from '../harvest';

// Wrap a JSON payload the way Sonnet returns it (string inside content[].text).
function sonnetText(payload: object | string): string {
  return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

// ---------- parseSonnetExtraction (pure, no API) ----------

test('direct URL → channelUrl filled, searchQuery null', () => {
  const r = parseSonnetExtraction(
    sonnetText({
      hasChannel: true,
      channelName: null,
      channelUrl: 'https://www.youtube.com/c/FauxCreateur',
      niche: 'cuisine',
      sizeHints: null,
      searchQuery: null,
    }),
  );
  assert.equal(r.hasChannel, true);
  assert.equal(r.channelUrl, 'https://www.youtube.com/c/FauxCreateur');
  assert.equal(r.searchQuery, null);
});

test('channel name only → channelName + searchQuery = name', () => {
  const r = parseSonnetExtraction(
    sonnetText({
      hasChannel: true,
      channelName: 'TECHNOVA',
      channelUrl: null,
      niche: 'tech',
      sizeHints: null,
      searchQuery: 'TECHNOVA',
    }),
  );
  assert.equal(r.channelName, 'TECHNOVA');
  assert.equal(r.channelUrl, null);
  assert.equal(r.searchQuery, 'TECHNOVA');
});

test('niche only → searchQuery = person + niche, no name/url', () => {
  const r = parseSonnetExtraction(
    sonnetText({
      hasChannel: true,
      channelName: null,
      channelUrl: null,
      niche: 'cybersécurité',
      sizeHints: null,
      searchQuery: 'Théo Lefèvre cybersécurité',
    }),
  );
  assert.equal(r.channelName, null);
  assert.equal(r.channelUrl, null);
  assert.equal(r.searchQuery, 'Théo Lefèvre cybersécurité');
});

test('hasChannel:false → all string fields null', () => {
  const r = parseSonnetExtraction(
    sonnetText({
      hasChannel: false,
      channelName: 'should-be-ignored',
      channelUrl: 'https://youtube.com/ignored',
      niche: 'x',
      sizeHints: 'y',
      searchQuery: 'z',
    }),
  );
  assert.deepEqual(r, {
    hasChannel: false,
    channelName: null,
    channelUrl: null,
    niche: null,
    sizeHints: null,
    searchQuery: null,
  });
});

test('sizeHints is preserved verbatim', () => {
  const r = parseSonnetExtraction(
    sonnetText({
      hasChannel: true,
      channelName: null,
      channelUrl: null,
      niche: 'domotique',
      sizeHints: '15000 abonnés',
      searchQuery: 'Inès Moreau domotique',
    }),
  );
  assert.equal(r.sizeHints, '15000 abonnés');
});

test('strips ```json fences before parsing', () => {
  const r = parseSonnetExtraction(
    '```json\n{"hasChannel":true,"channelUrl":"https://youtu.be/abc"}\n```',
  );
  assert.equal(r.hasChannel, true);
  assert.equal(r.channelUrl, 'https://youtu.be/abc');
});

test('malformed response → EMPTY, no throw', () => {
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.equal(parseSonnetExtraction('not json at all').hasChannel, false);
    assert.equal(
      parseSonnetExtraction('Here is the result: {"hasChannel": true')
        .hasChannel,
      false,
    );
    assert.deepEqual(parseSonnetExtraction(''), {
      hasChannel: false,
      channelName: null,
      channelUrl: null,
      niche: null,
      sizeHints: null,
      searchQuery: null,
    });
  } finally {
    console.error = origErr;
  }
});

// ---------- extractYoutubeFromLinkedin (mocked fetch, no real API) ----------

const SAMPLE_PROFILE: LinkedInProfile = {
  linkedinUrl: 'https://www.linkedin.com/in/camille-roy-0001',
  firstName: 'Camille',
  lastName: 'Roy',
  headline: 'Formatrice tech',
  about: 'Chaîne TECHNOVA',
  experiences: [
    { position: 'Créatrice Chaîne YouTube TECHNOVA', companyName: 'YouTube', description: null },
  ],
};

test('extractYoutubeFromLinkedin sends claude-sonnet-4-6 and parses the reply', async () => {
  const realFetch = globalThis.fetch;
  const origKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-key';
  let sentBody: string | undefined;
  globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
    sentBody = init?.body;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          { type: 'text', text: '{"hasChannel":true,"channelName":"TECHNOVA","searchQuery":"TECHNOVA"}' },
        ],
      }),
    };
  }) as unknown as typeof fetch;
  try {
    const r = await extractYoutubeFromLinkedin(SAMPLE_PROFILE);
    assert.equal(r.channelName, 'TECHNOVA');
    assert.equal(r.searchQuery, 'TECHNOVA');
    assert.ok(sentBody, 'expected a request body');
    const body = JSON.parse(sentBody as string) as { model: string };
    assert.equal(body.model, 'claude-sonnet-4-6');
  } finally {
    globalThis.fetch = realFetch;
    process.env.ANTHROPIC_API_KEY = origKey;
  }
});

test('extractYoutubeFromLinkedin throws on a non-ok API response', async () => {
  const realFetch = globalThis.fetch;
  const origKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-key';
  globalThis.fetch = (async () => ({
    ok: false,
    status: 429,
    text: async () => 'rate limited',
  })) as unknown as typeof fetch;
  try {
    await assert.rejects(() => extractYoutubeFromLinkedin(SAMPLE_PROFILE), /429/);
  } finally {
    globalThis.fetch = realFetch;
    process.env.ANTHROPIC_API_KEY = origKey;
  }
});
