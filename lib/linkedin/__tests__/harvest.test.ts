import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mapApifyItemToProfile, type LinkedInProfile } from '../harvest';

// Real HarvestAPI dataset (10 FR profiles), trimmed to the mapped fields but
// keeping the native `experience` array shape the wrapper receives in prod.
const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(
  readFileSync(join(here, 'fixtures/harvestapi-profiles.sample.json'), 'utf8'),
) as Record<string, unknown>[];

const profiles: LinkedInProfile[] = raw.map(mapApifyItemToProfile);

function byName(first: string): LinkedInProfile {
  const p = profiles.find((x) => x.firstName === first);
  assert.ok(p, `expected a profile with firstName=${first}`);
  return p;
}

test('maps all 10 fixture profiles', () => {
  assert.equal(profiles.length, 10);
});

test('every mapped profile has a non-empty linkedinUrl, about and headline', () => {
  for (const p of profiles) {
    assert.ok(p.linkedinUrl.length > 0, `missing linkedinUrl for ${p.firstName}`);
    assert.ok(p.about && p.about.length > 0, `missing about for ${p.firstName}`);
    assert.ok(p.headline && p.headline.length > 0, `missing headline for ${p.firstName}`);
  }
});

test('Jonathan Parker keeps his "Maison Digitale" YouTube experience', () => {
  const jonathan = byName('Jonathan');
  const yt = jonathan.experiences.find(
    (e) =>
      e.companyName === 'YouTube' && /Maison Digitale/.test(e.position ?? ''),
  );
  assert.ok(yt, 'expected a YouTube / Maison Digitale experience');
});

test('experience objects expose only position/companyName/description', () => {
  const exp = byName('Jonathan').experiences[0];
  assert.deepEqual(Object.keys(exp).sort(), [
    'companyName',
    'description',
    'position',
  ]);
});

test('accented linkedinUrl is preserved (Axel Guérot)', () => {
  const axel = byName('Axel');
  assert.match(axel.linkedinUrl, /^https:\/\/www\.linkedin\.com\/in\//);
  assert.ok(axel.linkedinUrl.includes('guérot'));
});

test('mapper is defensive on minimal / malformed items', () => {
  const empty = mapApifyItemToProfile({});
  assert.equal(empty.linkedinUrl, '');
  assert.equal(empty.about, null);
  assert.deepEqual(empty.experiences, []);

  const fromSlug = mapApifyItemToProfile({ publicIdentifier: 'jane-doe' });
  assert.equal(fromSlug.linkedinUrl, 'https://www.linkedin.com/in/jane-doe');

  const badExp = mapApifyItemToProfile({
    linkedinUrl: 'https://www.linkedin.com/in/x',
    experience: [{ position: 'Founder' }, null, 'garbage', { companyName: 'YouTube' }],
  });
  assert.equal(badExp.experiences.length, 4);
  assert.equal(badExp.experiences[0].position, 'Founder');
  assert.equal(badExp.experiences[0].companyName, null);
  assert.equal(badExp.experiences[3].companyName, 'YouTube');
});
