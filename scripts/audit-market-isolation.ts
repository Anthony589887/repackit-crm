// Market-isolation audit. Answers three questions:
//   1. How are leads distributed across target_market?
//   2. Are there any leads missing target_market or language?
//   3. Are there incoherences between country and target_market (so a human
//      can decide whether to keep the override or reclassify)?
//
// Usage: npm run audit:market   (or tsx scripts/audit-market-isolation.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { inferMarketFromCountry } from '../lib/markets';

function loadEnv(): void {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [k, ...v] = trimmed.split('=');
    if (k && v.length) process.env[k.trim()] = v.join('=').trim();
  }
}

function makeClient(): Client {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url) throw new Error('TURSO_DATABASE_URL is not set');
  return createClient({ url, authToken });
}

async function main(): Promise<void> {
  loadEnv();
  const db = makeClient();

  console.log('=== 1. Total leads by target_market ===');
  const byMarket = await db.execute(
    `SELECT target_market, COUNT(*) as c FROM leads GROUP BY target_market ORDER BY c DESC`,
  );
  let total = 0;
  for (const row of byMarket.rows) {
    const market = String(row.target_market);
    const c = Number(row.c);
    total += c;
    console.log(`  ${market.padEnd(5)} ${c}`);
  }
  console.log(`  ----`);
  console.log(`  total ${total}`);

  console.log('\n=== 2. Rows with NULL target_market or language ===');
  const nullMarket = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE target_market IS NULL`,
  );
  const nullLang = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE language IS NULL`,
  );
  console.log(`  target_market IS NULL : ${nullMarket.rows[0]?.c ?? 0}`);
  console.log(`  language      IS NULL : ${nullLang.rows[0]?.c ?? 0}`);

  console.log('\n=== 3. Country / target_market mismatches ===');
  // Pull every row and compute the expected market from its country. Any
  // divergence is printed — a divergence is not necessarily a bug (the field
  // can be overridden manually), so this is informational.
  const all = await db.execute(
    `SELECT id, channel_name, country, target_market, language FROM leads ORDER BY id`,
  );
  const mismatches: Array<{
    id: number;
    name: string;
    country: string | null;
    stored: string;
    expected: string;
  }> = [];
  for (const row of all.rows) {
    const country = row.country === null ? null : String(row.country);
    const stored = String(row.target_market);
    const expected = inferMarketFromCountry(country);
    if (stored !== expected) {
      mismatches.push({
        id: Number(row.id),
        name: String(row.channel_name),
        country,
        stored,
        expected,
      });
    }
  }
  if (mismatches.length === 0) {
    console.log('  (none — every lead matches inferMarketFromCountry output)');
  } else {
    console.log(
      `  ${mismatches.length} mismatches (override or leftover — review manually):`,
    );
    for (const m of mismatches) {
      console.log(
        `    #${String(m.id).padEnd(4)} ${m.name.padEnd(40)} country=${(m.country ?? '<null>').padEnd(6)} stored=${m.stored.padEnd(5)} expected=${m.expected}`,
      );
    }
  }

  console.log('\n=== 4. Sample of 5 leads per market ===');
  for (const market of ['fr', 'us', 'row'] as const) {
    console.log(`\n  -- ${market.toUpperCase()} --`);
    const sample = await db.execute({
      sql: `SELECT id, channel_name, country, language, subscribers
              FROM leads WHERE target_market = ?
              ORDER BY subscribers DESC LIMIT 5`,
      args: [market],
    });
    if (sample.rows.length === 0) {
      console.log('    (none)');
      continue;
    }
    for (const row of sample.rows) {
      console.log(
        `    #${String(row.id).padEnd(4)} ${String(row.channel_name).padEnd(40)} ` +
          `country=${(row.country === null ? '<null>' : String(row.country)).padEnd(6)} ` +
          `lang=${String(row.language).padEnd(3)} subs=${row.subscribers}`,
      );
    }
  }

  console.log('\nAudit done.');
}

main().catch((err) => {
  console.error(`Audit FAILED: ${(err as Error).message}`);
  process.exit(1);
});
