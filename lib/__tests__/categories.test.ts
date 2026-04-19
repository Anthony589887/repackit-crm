import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  categories,
  getCategoriesByIcp,
  getCategoriesByMarket,
  getCategoryById,
  type Category,
} from '../categories';
import { TARGET_MARKETS, LANGUAGES } from '../markets';

// ---- structural invariants ----

test('every category has all required fields', () => {
  for (const c of categories) {
    assert.equal(typeof c.id, 'string', `id on ${c.id}`);
    assert.ok(c.id.length > 0, `non-empty id`);
    assert.equal(typeof c.name, 'string', `name on ${c.id}`);
    assert.ok(c.name.length > 0, `non-empty name on ${c.id}`);
    assert.ok(TARGET_MARKETS.includes(c.target_market), `target_market valid on ${c.id}`);
    assert.ok(LANGUAGES.includes(c.language), `language valid on ${c.id}`);
    assert.ok(
      ['icp1', 'icp2', 'icp3'].includes(c.icp),
      `icp valid on ${c.id}`,
    );
    assert.equal(typeof c.niche, 'string', `niche on ${c.id}`);
    assert.ok(c.niche.length > 0, `non-empty niche on ${c.id}`);
    assert.ok(Array.isArray(c.queries), `queries array on ${c.id}`);
    assert.equal(c.queries.length, 5, `exactly 5 queries on ${c.id}`);
    assert.equal(
      typeof c.subscribers_min,
      'number',
      `subscribers_min on ${c.id}`,
    );
    assert.equal(
      typeof c.subscribers_max,
      'number',
      `subscribers_max on ${c.id}`,
    );
    assert.ok(
      c.subscribers_min < c.subscribers_max,
      `min < max on ${c.id}`,
    );
  }
});

test('category IDs are unique', () => {
  const ids = categories.map((c) => c.id);
  const dedup = new Set(ids);
  assert.equal(ids.length, dedup.size, 'duplicate category id detected');
});

test('no empty or duplicated queries within a category', () => {
  for (const c of categories) {
    const seen = new Set<string>();
    for (const q of c.queries) {
      assert.equal(typeof q, 'string', `query must be string on ${c.id}`);
      assert.ok(q.trim().length > 0, `empty query on ${c.id}`);
      assert.ok(!seen.has(q), `duplicate query "${q}" within ${c.id}`);
      seen.add(q);
    }
  }
});

// ---- FR bucket ----

const FR = getCategoriesByMarket('fr');

test('at least 10 FR categories exist', () => {
  assert.ok(
    FR.length >= 10,
    `expected >=10 FR categories, got ${FR.length}`,
  );
});

test('every FR category has target_market=fr, language=fr, 2000-30000 subs', () => {
  for (const c of FR) {
    assert.equal(c.target_market, 'fr', `${c.id}.target_market`);
    assert.equal(c.language, 'fr', `${c.id}.language`);
    assert.equal(c.subscribers_min, 2000, `${c.id}.subscribers_min`);
    assert.equal(c.subscribers_max, 30000, `${c.id}.subscribers_max`);
  }
});

test('every FR category has a sub_niche defined', () => {
  for (const c of FR) {
    assert.ok(
      c.sub_niche && c.sub_niche.length > 0,
      `${c.id} is missing sub_niche`,
    );
  }
});

test('the 10 FR categories from the Chantier 2 spec are all present', () => {
  const expected = [
    'infopreneurs-formateurs-fr',
    'coachs-business-mindset-fr',
    'rentiers-immobilier-fr',
    'freelances-independants-fr',
    'marketing-digital-acquisition-fr',
    'trading-bourse-crypto-fr',
    'ecommerce-amazon-fba-fr',
    'consultants-experts-b2b-fr',
    'sante-coaches-business-fr',
    'saas-startup-founders-fr',
  ];
  for (const id of expected) {
    const c = getCategoryById(id);
    assert.ok(c, `FR category ${id} not found`);
  }
});

// Chantier 2.5 — FR niches must be FR-native, not English labels.
test('FR categories use FR-native niche and sub_niche values', () => {
  // Whitelist. Any niche on an FR category must be in this set, which
  // prevents a regression back to EN labels (real-estate, health-wellness,
  // education, etc.).
  const FR_NICHES = new Set([
    'formation',
    'coaching',
    'immobilier',
    'freelance',
    'marketing',
    'finance',
    'ecommerce',
    'consulting',
    'sante-bien-etre',
    'saas',
  ]);
  // Niches we explicitly banned from FR categories because they were the
  // pre-Chantier-2.5 English labels. If any of these come back on a FR
  // category it's a regression.
  const BANNED_ON_FR = new Set([
    'real-estate',
    'health-wellness',
    'education',
    'business-coach', // was the old sub_niche spelling
    'digital-marketing', // ditto
  ]);
  for (const c of FR) {
    assert.ok(
      FR_NICHES.has(c.niche),
      `FR ${c.id} has non-FR-native niche '${c.niche}'`,
    );
    assert.ok(
      !BANNED_ON_FR.has(c.niche),
      `FR ${c.id} niche '${c.niche}' is a banned EN label`,
    );
    if (c.sub_niche) {
      assert.ok(
        !BANNED_ON_FR.has(c.sub_niche),
        `FR ${c.id} sub_niche '${c.sub_niche}' is a banned EN label`,
      );
    }
  }
});

test('FR native niche/sub_niche mapping matches the Chantier 2.5 spec', () => {
  const expected: Record<string, { niche: string; sub_niche: string }> = {
    'infopreneurs-formateurs-fr': {
      niche: 'formation',
      sub_niche: 'formateur-en-ligne',
    },
    'coachs-business-mindset-fr': {
      niche: 'coaching',
      sub_niche: 'coach-business',
    },
    'rentiers-immobilier-fr': {
      niche: 'immobilier',
      sub_niche: 'locatif-lmnp',
    },
    'freelances-independants-fr': {
      niche: 'freelance',
      sub_niche: 'independant',
    },
    'marketing-digital-acquisition-fr': {
      niche: 'marketing',
      sub_niche: 'marketing-digital',
    },
    'trading-bourse-crypto-fr': {
      niche: 'finance',
      sub_niche: 'trading-investissement',
    },
    'ecommerce-amazon-fba-fr': {
      niche: 'ecommerce',
      sub_niche: 'amazon-fba-dropshipping',
    },
    'consultants-experts-b2b-fr': {
      niche: 'consulting',
      sub_niche: 'b2b-consulting',
    },
    'sante-coaches-business-fr': {
      niche: 'sante-bien-etre',
      sub_niche: 'coach-sante',
    },
    'saas-startup-founders-fr': {
      niche: 'saas',
      sub_niche: 'startup-fondateur',
    },
  };
  for (const [id, want] of Object.entries(expected)) {
    const c = getCategoryById(id);
    assert.ok(c, `missing ${id}`);
    if (!c) continue;
    assert.equal(c.niche, want.niche, `${id}.niche`);
    assert.equal(c.sub_niche, want.sub_niche, `${id}.sub_niche`);
  }
});

test('sub_niche is optional on the Category type (compile-time check)', () => {
  // Type-level: this object literal must compile without `sub_niche`.
  const ghost: Category = {
    id: '__ghost',
    name: 'Ghost',
    target_market: 'row',
    language: 'en',
    icp: 'icp1',
    niche: 'ghost',
    queries: ['a', 'b', 'c', 'd', 'e'],
    subscribers_min: 1,
    subscribers_max: 2,
  };
  assert.equal(ghost.sub_niche, undefined);
});

// ---- US bucket (back-compat) ----

const US = getCategoriesByMarket('us');

test('at least 10 legacy US categories survived the migration', () => {
  // Pre-Chantier-2 there were 25 US categories; we explicitly keep all of them.
  assert.ok(
    US.length >= 10,
    `expected >=10 US categories, got ${US.length}`,
  );
});

test('every legacy US category has target_market=us, language=en, niche=id', () => {
  for (const c of US) {
    assert.equal(c.target_market, 'us', `${c.id}.target_market`);
    assert.equal(c.language, 'en', `${c.id}.language`);
    // DB-compat: the scraper used to pass category.id as niche. We kept that
    // mapping so re-scraping an existing US category doesn't rewrite niches
    // on already-stored leads.
    assert.equal(c.niche, c.id, `${c.id}.niche !== id`);
  }
});

// ---- helpers ----

test('getCategoriesByIcp filters correctly', () => {
  for (const icp of ['icp1', 'icp2', 'icp3'] as const) {
    const subset = getCategoriesByIcp(icp);
    for (const c of subset) {
      assert.equal(c.icp, icp);
    }
  }
});

test('getCategoriesByMarket filters correctly', () => {
  const all: Category[] = [
    ...getCategoriesByMarket('fr'),
    ...getCategoriesByMarket('us'),
    ...getCategoriesByMarket('row'),
  ];
  assert.equal(all.length, categories.length);
});

test('getCategoryById returns undefined for unknown id', () => {
  assert.equal(getCategoryById('does-not-exist-xyz'), undefined);
});
