import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  inferLanguageFromMarket,
  inferMarketFromCountry,
  MARKET_LABELS,
  LANGUAGE_LABELS,
  TARGET_MARKETS,
  LANGUAGES,
} from '../markets';

// ---- inferMarketFromCountry ----

test('inferMarketFromCountry: FR → fr', () => {
  assert.equal(inferMarketFromCountry('FR'), 'fr');
});

test('inferMarketFromCountry: US → us', () => {
  assert.equal(inferMarketFromCountry('US'), 'us');
});

test('inferMarketFromCountry: CA → us (tier-1 english)', () => {
  assert.equal(inferMarketFromCountry('CA'), 'us');
});

test('inferMarketFromCountry: GB → us', () => {
  assert.equal(inferMarketFromCountry('GB'), 'us');
});

test('inferMarketFromCountry: AU → us', () => {
  assert.equal(inferMarketFromCountry('AU'), 'us');
});

test('inferMarketFromCountry: IE → us', () => {
  assert.equal(inferMarketFromCountry('IE'), 'us');
});

test('inferMarketFromCountry: NZ → us', () => {
  assert.equal(inferMarketFromCountry('NZ'), 'us');
});

test('inferMarketFromCountry: JP → row', () => {
  assert.equal(inferMarketFromCountry('JP'), 'row');
});

test('inferMarketFromCountry: null → row', () => {
  assert.equal(inferMarketFromCountry(null), 'row');
});

test('inferMarketFromCountry: undefined → row', () => {
  assert.equal(inferMarketFromCountry(undefined), 'row');
});

test('inferMarketFromCountry: empty string → row', () => {
  assert.equal(inferMarketFromCountry(''), 'row');
});

test('inferMarketFromCountry is case-insensitive: fr → fr', () => {
  assert.equal(inferMarketFromCountry('fr'), 'fr');
});

// ---- inferLanguageFromMarket ----

test('inferLanguageFromMarket: fr → fr', () => {
  assert.equal(inferLanguageFromMarket('fr'), 'fr');
});

test('inferLanguageFromMarket: us → en', () => {
  assert.equal(inferLanguageFromMarket('us'), 'en');
});

test('inferLanguageFromMarket: row → en', () => {
  assert.equal(inferLanguageFromMarket('row'), 'en');
});

// ---- taxonomy sanity ----

test('TARGET_MARKETS contains the 3 expected buckets', () => {
  assert.deepEqual([...TARGET_MARKETS].sort(), ['fr', 'row', 'us']);
});

test('LANGUAGES contains fr/en/es', () => {
  assert.deepEqual([...LANGUAGES].sort(), ['en', 'es', 'fr']);
});

test('MARKET_LABELS has a human label for every market', () => {
  for (const m of TARGET_MARKETS) {
    assert.ok(MARKET_LABELS[m] && MARKET_LABELS[m].length > 0);
  }
});

test('LANGUAGE_LABELS has a human label for every language', () => {
  for (const l of LANGUAGES) {
    assert.ok(LANGUAGE_LABELS[l] && LANGUAGE_LABELS[l].length > 0);
  }
});
