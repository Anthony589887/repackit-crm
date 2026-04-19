import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { extractEmails, validateEmail } from '../email';

function values(text: string): string[] {
  return extractEmails(text).map((r) => r.value);
}

// ---------- POSITIVES ----------

test('1. extracts a plain email', () => {
  assert.deepEqual(values('Contact: hello@example.com'), [
    'hello@example.com',
  ]);
});

test('2. extracts an email with plus tag and dot in local part', () => {
  assert.deepEqual(values('john.doe+work@company.io'), [
    'john.doe+work@company.io',
  ]);
});

test('3. lowercases an upper-case email', () => {
  assert.deepEqual(values('Reach me at MARIE@DOMAIN.FR'), [
    'marie@domain.fr',
  ]);
});

// ---------- REJECTED ----------

test('4. rejects noreply', () => {
  assert.deepEqual(values('noreply@anything.com'), []);
});

test('5. rejects no-reply', () => {
  assert.deepEqual(values('no-reply@example.com'), []);
});

test('6. rejects wordpress sender', () => {
  assert.deepEqual(values('wordpress@server.com'), []);
});

test('7. rejects mailer-daemon', () => {
  assert.deepEqual(values('mailer-daemon@x.com'), []);
});

test('8. rejects postmaster', () => {
  assert.deepEqual(values('postmaster@x.com'), []);
});

test('9. rejects bounce sender', () => {
  assert.deepEqual(values('bounce@mailer.io'), []);
});

test('10. rejects cloudfront junk domain', () => {
  assert.deepEqual(values('info@cloudfront.net'), []);
});

// ---------- EDGE ----------

test('11. validateEmail rejects missing domain', () => {
  assert.equal(validateEmail('user@'), false);
});

test('12. validateEmail rejects missing local part', () => {
  assert.equal(validateEmail('@domain.com'), false);
});

test('13. validateEmail rejects double dot in local part', () => {
  assert.equal(validateEmail('user..name@domain.com'), false);
});
