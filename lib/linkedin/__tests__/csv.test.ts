import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseWaalaxyCsv } from '../csv';

// BOM + mixed-case/spaced headers + accents + an all-empty row + a row with a
// malformed URL + a scheme-less URL row.
const CSV =
  '﻿First Name,Last Name,LinkedIn URL,Company Name,Occupation,Country\n' +
  'Axel,Guérot,https://www.linkedin.com/in/axel-guerot/,CyberSec SAS,Expert cybersécurité,France\n' +
  'Sofia,Incorvaïa,https://www.linkedin.com/in/sofia-incorvaia,,Coach business,France\n' +
  ',,,,,\n' +
  'Bad,Row,not-a-url,Foo,Bar,France\n' +
  'Frédéric,Martin,linkedin.com/in/frederic-martin,Maison Digitale,Formateur,France\n';

test('keeps only rows with a valid LinkedIn URL (drops empty + malformed)', () => {
  const rows = parseWaalaxyCsv(CSV);
  assert.equal(rows.length, 3);
});

test('strips BOM and maps aliased headers, preserving accents', () => {
  const [axel] = parseWaalaxyCsv(CSV);
  assert.equal(axel.firstName, 'Axel');
  assert.equal(axel.lastName, 'Guérot');
  assert.equal(axel.companyName, 'CyberSec SAS');
  assert.equal(axel.jobTitle, 'Expert cybersécurité');
  assert.equal(axel.country, 'France');
});

test('normalizes the LinkedIn URL (trailing slash stripped)', () => {
  const [axel] = parseWaalaxyCsv(CSV);
  assert.equal(axel.linkedinUrl, 'https://www.linkedin.com/in/axel-guerot');
});

test('empty cells become null', () => {
  const sofia = parseWaalaxyCsv(CSV)[1];
  assert.equal(sofia.companyName, null);
  assert.equal(sofia.lastName, 'Incorvaïa');
});

test('recovers a scheme-less LinkedIn URL', () => {
  const fred = parseWaalaxyCsv(CSV)[2];
  assert.equal(fred.linkedinUrl, 'https://linkedin.com/in/frederic-martin');
  assert.equal(fred.firstName, 'Frédéric');
});

test('auto-detects a semicolon-delimited FR export with FR headers', () => {
  const semi =
    'prenom;nom;profile_url\n' +
    'Jean;Dupont;https://www.linkedin.com/in/jean-dupont\n';
  const rows = parseWaalaxyCsv(semi);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].firstName, 'Jean');
  assert.equal(rows[0].lastName, 'Dupont');
  assert.equal(rows[0].linkedinUrl, 'https://www.linkedin.com/in/jean-dupont');
});

test('handles empty input', () => {
  assert.deepEqual(parseWaalaxyCsv(''), []);
});
