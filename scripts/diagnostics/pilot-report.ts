// Read-only post-scrape report for the rentiers-immobilier-fr pilot.
// Computes per-query, category-level, and sample breakdowns from the DB
// — no network, no API, no mutation.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

function loadEnv(): void {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [k, ...v] = t.split('=');
    if (k && v.length) process.env[k.trim()] = v.join('=').trim();
  }
}

function makeClient(): Client {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error('TURSO_DATABASE_URL is not set');
  return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
}

const QUERIES = [
  'mon premier investissement locatif bilan',
  'revenus location courte durée airbnb',
  'stratégie LMNP immeuble de rapport',
  'formation investissement immobilier avis',
  "comment j'ai quitté mon travail grâce à l'immobilier",
];

async function main() {
  loadEnv();
  const db = makeClient();

  // --- Per-query NEW inserted (derived from source_query) -------------
  console.log('=== Per-query NEW inserts (last hour, niche=immobilier) ===');
  console.log('');
  for (let i = 0; i < QUERIES.length; i++) {
    const q = QUERIES[i];
    const res = await db.execute({
      sql: `SELECT COUNT(*) as c FROM leads
             WHERE target_market='fr'
               AND niche='immobilier'
               AND source_query = ?
               AND julianday(scraped_at) >= julianday(datetime('now','-1 hour'))`,
      args: [q],
    });
    const n = Number(res.rows[0]?.c ?? 0);
    console.log(`  Query ${i + 1}/5 : "${q}"`);
    console.log(`    NEW inserted : ${n}`);
    console.log('');
  }

  // --- SQL counts -----------------------------------------------------
  console.log('=== SQL counts ===');
  const qs: Array<[string, string]> = [
    ['Total FR leads', "SELECT COUNT(*) FROM leads WHERE target_market='fr'"],
    [
      'FR leads niche=immobilier',
      "SELECT COUNT(*) FROM leads WHERE target_market='fr' AND niche='immobilier'",
    ],
    [
      'FR leads sub_niche=locatif-lmnp',
      "SELECT COUNT(*) FROM leads WHERE target_market='fr' AND sub_niche='locatif-lmnp'",
    ],
    [
      'FR leads scraped in last hour',
      "SELECT COUNT(*) FROM leads WHERE target_market='fr' AND julianday(scraped_at) >= julianday(datetime('now','-1 hour'))",
    ],
  ];
  for (const [label, sql] of qs) {
    const r = await db.execute(sql);
    const firstCol = Object.keys(r.rows[0] ?? {})[0];
    const v = firstCol ? r.rows[0][firstCol] : 0;
    console.log(`  ${label.padEnd(32)} : ${v}`);
  }
  console.log('');

  // --- Sample of 15 most recent leads --------------------------------
  console.log('=== Sample: 15 most recent rentiers-immobilier-fr leads ===');
  const sample = await db.execute(
    `SELECT id, channel_name, subscribers, country, language, target_market,
            niche, sub_niche, channel_url, source_query,
            SUBSTR(description_preview, 1, 150) as desc_preview
       FROM leads
      WHERE target_market='fr' AND niche='immobilier'
        AND julianday(scraped_at) >= julianday(datetime('now','-1 hour'))
      ORDER BY id DESC
      LIMIT 15`,
  );

  const sep = '  ' + '-'.repeat(110);
  for (const row of sample.rows) {
    console.log(sep);
    console.log(
      `  #${String(row.id).padEnd(5)} ${String(row.channel_name).padEnd(48)} ${String(row.subscribers).padStart(8)} subs  country=${row.country === null ? '<null>' : String(row.country)}`,
    );
    console.log(
      `         lang=${row.language}   market=${row.target_market}   niche=${row.niche}   sub=${row.sub_niche ?? '<null>'}`,
    );
    console.log(`         url=${row.channel_url}`);
    console.log(`         q="${row.source_query}"`);
    const dp = row.desc_preview === null ? '<null>' : String(row.desc_preview);
    console.log(`         desc="${dp.replace(/\s+/g, ' ').slice(0, 130)}"`);
  }
  console.log(sep);
  console.log(`  (${sample.rows.length} rows)`);
}

void main();
