import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { templates, getTemplatesFor } from '../templates';
import { LANGUAGES } from '../markets';

test('every template declares a valid language', () => {
  for (const t of templates) {
    assert.ok(
      LANGUAGES.includes(t.language),
      `${t.id} has invalid language ${t.language}`,
    );
  }
});

test('all current templates are language=en (Chantier 2.5 baseline)', () => {
  for (const t of templates) {
    assert.equal(t.language, 'en', `${t.id} must be tagged en`);
  }
});

test('getTemplatesFor(fr) returns empty while no FR templates exist', () => {
  // Explicitly the expected empty state — Serge will add FR templates later.
  for (const channel of ['instagram', 'email'] as const) {
    const t = getTemplatesFor('icp1', channel, 'fr');
    assert.equal(t.length, 0, `expected 0 FR ${channel} templates, got ${t.length}`);
  }
});

test('getTemplatesFor(en) returns the existing pool', () => {
  const ig = getTemplatesFor('icp1', 'instagram', 'en');
  assert.ok(ig.length > 0, 'should have at least one EN IG template');
  // icp1 templates + any 'all' templates
  for (const t of ig) {
    assert.equal(t.channel, 'instagram');
    assert.equal(t.language, 'en');
    assert.ok(t.icp === 'icp1' || t.icp === 'all');
  }
});

test('getTemplatesFor never leaks a template from a different language', () => {
  // Sanity: ask for es, get nothing (no es templates defined).
  const es = getTemplatesFor('icp1', 'email', 'es');
  assert.equal(es.length, 0);
});
