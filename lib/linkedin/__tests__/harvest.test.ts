import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  mapApifyItemToProfile,
  interpretRunStatus,
  type LinkedInProfile,
} from '../harvest';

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

test('Camille Roy keeps her "TECHNOVA" YouTube experience', () => {
  const camille = byName('Camille');
  const yt = camille.experiences.find(
    (e) => e.companyName === 'YouTube' && /TECHNOVA/.test(e.position ?? ''),
  );
  assert.ok(yt, 'expected a YouTube / TECHNOVA experience');
});

test('experience objects expose only position/companyName/description', () => {
  const exp = byName('Camille').experiences[0];
  assert.deepEqual(Object.keys(exp).sort(), [
    'companyName',
    'description',
    'position',
  ]);
});

test('accented linkedinUrl is preserved (Théo Lefèvre)', () => {
  const theo = byName('Théo');
  assert.match(theo.linkedinUrl, /^https:\/\/www\.linkedin\.com\/in\//);
  assert.ok(theo.linkedinUrl.includes('lefèvre'));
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

test('interpretRunStatus flags ready / failed / in-progress', () => {
  assert.deepEqual(interpretRunStatus('SUCCEEDED'), { ready: true, failed: false });
  assert.deepEqual(interpretRunStatus('RUNNING'), { ready: false, failed: false });
  assert.deepEqual(interpretRunStatus('READY'), { ready: false, failed: false });
  assert.deepEqual(interpretRunStatus('FAILED'), { ready: false, failed: true });
  assert.deepEqual(interpretRunStatus('TIMED-OUT'), { ready: false, failed: true });
  assert.deepEqual(interpretRunStatus('ABORTED'), { ready: false, failed: true });
});
