import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  extractInstagram,
  normalizeHandle,
  validateHandle,
} from '../instagram';

function values(text: string): string[] {
  return extractInstagram(text).map((r) => r.value);
}

// ---------- POSITIVE CASES ----------

test('1. extracts handle after "Instagram:" with @', () => {
  assert.deepEqual(values('Follow me on Instagram: @johndoe'), ['johndoe']);
});

test('2. extracts handle after "IG:" without @', () => {
  assert.deepEqual(values('IG: marie_artist'), ['marie_artist']);
});

test('3. extracts handle after "Insta - " with dot-separated handle', () => {
  assert.deepEqual(values('Insta - cooking.with.anna'), [
    'cooking.with.anna',
  ]);
});

test('4. extracts handle from full https IG URL', () => {
  assert.deepEqual(
    values('Check out https://www.instagram.com/guitar.master/'),
    ['guitar.master'],
  );
});

test('5. extracts handle from IG URL with query string', () => {
  assert.deepEqual(
    values('https://instagram.com/musictutor?utm_source=yt'),
    ['musictutor'],
  );
});

test('6. extracts both URL and text-mention handles', () => {
  const out = values(
    'Multi: instagram.com/firstuser and IG: @second_user',
  );
  assert.deepEqual(out.sort(), ['firstuser', 'second_user'].sort());
});

test('7. extracts handle with digits', () => {
  assert.deepEqual(values('instagram: @creator_2024'), ['creator_2024']);
});

// ---------- FALSE-POSITIVES THAT MUST BE REJECTED ----------

test('8. "gigging" must NOT produce "ging"', () => {
  const out = values(
    'I no longer make my living purely from gigging in clubs',
  );
  assert.equal(out.includes('ging'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('9. "designed" / "signed" must NOT produce "ned"', () => {
  const out = values('designed for beginners and signed artists');
  assert.equal(out.includes('ned'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('10. "nights" / "rights" / "copyrights" must NOT produce "ht" or "hts"', () => {
  const out = values('from nights of playing rights and copyrights');
  assert.equal(out.includes('ht'), false, JSON.stringify(out));
  assert.equal(out.includes('hts'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('11. "Instagram" mentioned without separator must NOT produce "gram"', () => {
  const out = values(
    "Let's Play Guitar! Find me on Instagram for daily content",
  );
  assert.equal(out.includes('gram'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('12. trailing "Instagram" with no handle must produce nothing', () => {
  const out = values('MIZO Guitar Lesson - check our Instagram');
  assert.equal(out.includes('gram'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('13. "right now ... eight songs" must NOT produce "ht"', () => {
  const out = values('right now we have eight songs available');
  assert.equal(out.includes('ht'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('14. /p/ path is reserved and must produce nothing', () => {
  const out = values('Visit instagram.com/p/ABC123 for the post');
  assert.equal(out.includes('p'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('15. /explore/ path is reserved and must produce nothing', () => {
  const out = values('Check instagram.com/explore/tags/guitar');
  assert.equal(out.includes('explore'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('16. /reel/ path is reserved and must produce nothing', () => {
  const out = values('instagram.com/reel/xyz');
  assert.equal(out.includes('reel'), false, JSON.stringify(out));
  assert.deepEqual(out, []);
});

test('17. "@instagram-clone.com" inside an email must produce nothing', () => {
  const out = values('Email me at hello@instagram-clone.com');
  assert.deepEqual(out, []);
});

test('18. "training is everything" must produce nothing', () => {
  const out = values('training is everything');
  assert.deepEqual(out, []);
});

// ---------- EDGE CASES ----------

test('19. validateHandle rejects single-char handle', () => {
  assert.equal(validateHandle('a'), false);
});

test('20. validateHandle rejects > 30 chars', () => {
  assert.equal(
    validateHandle('thisis_a_very_long_handle_that_exceeds_thirty_chars'),
    false,
  );
});

test('21. validateHandle rejects double dot', () => {
  assert.equal(validateHandle('john..doe'), false);
});

test('22. validateHandle rejects leading dot', () => {
  assert.equal(validateHandle('.johndoe'), false);
});

test('23. validateHandle rejects trailing dot', () => {
  assert.equal(validateHandle('johndoe.'), false);
});

test('24. validateHandle accepts mixed-case handle, normalize lowercases it', () => {
  assert.equal(validateHandle('John_Doe.123'), true);
  assert.equal(normalizeHandle('John_Doe.123'), 'john_doe.123');
});

test('25. dedupe across URL + text yields a single high-confidence result', () => {
  const out = extractInstagram('IG: @user1 and instagram.com/user1');
  assert.equal(out.length, 1);
  assert.equal(out[0].value, 'user1');
  assert.equal(out[0].confidence, 'high');
});
