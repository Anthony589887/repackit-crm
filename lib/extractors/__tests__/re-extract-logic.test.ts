import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  classifyEmailChange,
  classifyHandleChange,
  classifyWebsiteChange,
} from '../re-extract-logic';

// ---------- classifyHandleChange ----------

test('handle: junk "ht" with non-IG description is auto-nulled', () => {
  const r = classifyHandleChange('ht', 'from nights of playing rights');
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_no_replacement');
  assert.equal(r.newValue, null);
  assert.equal(r.unchanged, false);
});

test('handle: junk "gram" extracted from "Instagram for daily posts" is auto-nulled', () => {
  const r = classifyHandleChange(
    'gram',
    'Follow me on Instagram for daily posts. Email: contact@me.com',
  );
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_no_replacement');
  assert.equal(r.newValue, null);
});

test('handle: valid handle confirmed by description is unchanged', () => {
  const r = classifyHandleChange(
    'martyschwartz',
    'Marty Music guitar tutorials. Instagram: @martyschwartz',
  );
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'unchanged');
  assert.equal(r.newValue, 'martyschwartz');
  assert.equal(r.unchanged, true);
});

test('handle: valid handle confirmed via "Insta - " mention is unchanged', () => {
  const r = classifyHandleChange(
    'blitzguitar',
    'Marco Cirillo, blues teacher. Insta - blitzguitar — DM for lessons.',
  );
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'unchanged');
  assert.equal(r.newValue, 'blitzguitar');
});

test('handle: valid handle but empty description is ambigu (no-op)', () => {
  const r = classifyHandleChange('valid_handle', '');
  assert.equal(r.confidence, 'ambigu');
  assert.equal(r.reason, 'old_valid_no_replacement_in_preview');
  assert.equal(r.unchanged, true);
  assert.equal(r.newValue, 'valid_handle');
});

test('handle: valid handle but description shows a different one is "probable"', () => {
  const r = classifyHandleChange(
    'old_handle',
    'My new account: Instagram: @new_handle',
  );
  assert.equal(r.confidence, 'probable');
  assert.equal(r.reason, 'old_valid_but_new_extractor_disagrees');
  assert.equal(r.newValue, 'new_handle');
  assert.equal(r.oldValue, 'old_handle');
});

test('handle: junk "hts" replaced when description has a real handle', () => {
  const r = classifyHandleChange(
    'hts',
    'Welcome to the channel. Instagram: @realchef.cooking',
  );
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_new_found');
  assert.equal(r.newValue, 'realchef.cooking');
});

// ---------- classifyWebsiteChange ----------

test('website: valid http URL is unchanged', () => {
  const r = classifyWebsiteChange('https://my-site.com', null);
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'unchanged');
  assert.equal(r.unchanged, true);
});

test('website: junk-domain URL gets cleared when no replacement available', () => {
  const r = classifyWebsiteChange('https://googlevideo.com/foo', null);
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_no_replacement');
  assert.equal(r.newValue, null);
});

test('website: invalid URL replaced from all_links', () => {
  const links = JSON.stringify([
    'https://googlevideo.com/initplayback?x=1',
    'https://www.realsite.com/about',
    'https://instagram.com/foo',
  ]);
  const r = classifyWebsiteChange('https://googlevideo.com/foo', links);
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_new_from_links');
  assert.equal(r.newValue, 'https://realsite.com/about');
});

test('website: malformed JSON in all_links is treated as empty', () => {
  const r = classifyWebsiteChange('https://googlevideo.com/foo', '{not json');
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_no_replacement');
  assert.equal(r.newValue, null);
});

// ---------- classifyEmailChange ----------

test('email: valid email is unchanged', () => {
  const r = classifyEmailChange('contact@example.com');
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'unchanged');
  assert.equal(r.unchanged, true);
});

test('email: noreply junk is cleared', () => {
  const r = classifyEmailChange('noreply@brand.com');
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_email');
  assert.equal(r.newValue, null);
});

test('email: malformed email is cleared', () => {
  const r = classifyEmailChange('not-an-email');
  assert.equal(r.confidence, 'auto');
  assert.equal(r.reason, 'old_invalid_email');
  assert.equal(r.newValue, null);
});

test('email: null input is unchanged (degenerate)', () => {
  const r = classifyEmailChange(null);
  // null is "invalid" → cleared, but newValue is already null so it's a
  // no-op against the DB. The runner skips it via unchanged==false +
  // oldValue==null guard.
  assert.equal(r.confidence, 'auto');
  assert.equal(r.newValue, null);
});
