import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  extractDomain,
  extractWebsites,
  getTLD,
  validateWebsite,
} from '../website';

function values(text: string): string[] {
  return extractWebsites(text).map((r) => r.value);
}

// ---------- POSITIVES ----------

test('1. extracts https URL with www, normalizes to scheme + bare host', () => {
  assert.deepEqual(values('Visit https://www.mysite.com'), [
    'https://mysite.com',
  ]);
});

test('2. upgrades http to https on extraction', () => {
  assert.deepEqual(values('http://example.io is great'), [
    'https://example.io',
  ]);
});

test('3. accepts a www-only URL and adds https scheme', () => {
  assert.deepEqual(values('Find me on www.cookingclass.fr'), [
    'https://cookingclass.fr',
  ]);
});

test('4. ignores bare domain without scheme or www. prefix', () => {
  assert.deepEqual(values('My site: cooking-academy.com'), []);
});

// ---------- REJECTED (no real URL despite dots) ----------

test('5. ignores "Mr.Smith"', () => {
  assert.deepEqual(values('Mr.Smith said hello'), []);
});

test('6. ignores "U.S.A"', () => {
  assert.deepEqual(values('U.S.A based creator'), []);
});

test('7. ignores person names', () => {
  assert.deepEqual(values('John Lee Hooker is the best'), []);
});

test('8. ignores "i.e." / "e.g."', () => {
  assert.deepEqual(values('i.e. and e.g. are abbreviations'), []);
});

test('9. ignores "hello.world" phrase', () => {
  assert.deepEqual(values('hello.world is a phrase'), []);
});

test('10. rejects youtube.com (junk domain)', () => {
  assert.deepEqual(values('https://youtube.com/c/somechannel'), []);
});

test('11. rejects instagram.com (junk domain)', () => {
  assert.deepEqual(values('https://instagram.com/user'), []);
});

test('12. rejects googlevideo.com (junk domain)', () => {
  assert.deepEqual(values('https://googlevideo.com/path'), []);
});

test('13. rejects wixsite.com (junk hosted)', () => {
  assert.deepEqual(values('https://wixsite.com/mysite'), []);
});

test('14. rejects linktr.ee (junk aggregator)', () => {
  assert.deepEqual(values('https://linktr.ee/creator'), []);
});

test('15. rejects unknown TLD .zzz', () => {
  assert.deepEqual(values('https://example.zzz'), []);
});

// ---------- EDGE ----------

test('16. extractDomain lowercases and strips www', () => {
  assert.equal(
    extractDomain('https://WWW.Example.COM/path'),
    'example.com',
  );
});

test('17. extractDomain keeps subdomain intact', () => {
  assert.equal(
    extractDomain('http://sub.example.co.uk'),
    'sub.example.co.uk',
  );
});

test('18. getTLD recognises compound TLD co.uk', () => {
  assert.equal(getTLD('example.co.uk'), 'co.uk');
});

test('19. validateWebsite accepts .app TLD', () => {
  assert.equal(validateWebsite('https://my-cool-site.app'), true);
});

// ---------- STRICT JUNK_DOMAINS (apex + true subdomain only) ----------

test('20. validateWebsite accepts a domain that merely contains "instagram.com" as substring', () => {
  // myinstagram.com is NOT instagram.com nor a subdomain of it
  assert.equal(validateWebsite('https://myinstagram.com'), true);
});

test('21. validateWebsite rejects a true subdomain of youtube.com', () => {
  assert.equal(validateWebsite('https://creator.youtube.com'), false);
});

test('22. validateWebsite accepts a domain that merely contains "google.com" as substring', () => {
  assert.equal(validateWebsite('https://not-google.com'), true);
});

// ---------- EXTENDED KNOWN_TLDS ----------

test('23. validateWebsite accepts .coach TLD', () => {
  assert.equal(validateWebsite('https://my-coach.coach'), true);
});

test('24. validateWebsite accepts .studios TLD', () => {
  assert.equal(validateWebsite('https://creator.studios'), true);
});

test('25. validateWebsite accepts .life TLD', () => {
  assert.equal(validateWebsite('https://creator.life'), true);
});

test('26. validateWebsite still rejects unknown .zzz TLD', () => {
  assert.equal(validateWebsite('https://example.zzz'), false);
});
