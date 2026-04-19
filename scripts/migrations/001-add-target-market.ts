// Migration 001 — add `target_market` + `language` to `leads`
// and `template_language` to `outreach_events`.
//
// Safe to run multiple times (each ALTER is wrapped in try/catch on the
// "duplicate column" error). Always runs a backup via scripts/backup-turso.ts
// first so a full rollback is possible even if the DROP COLUMN path fails.
//
// Usage: tsx scripts/migrations/001-add-target-market.ts
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { runBackup } from '../backup-turso';
import { inferMarketFromCountry, inferLanguageFromMarket } from '../../lib/markets';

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

async function addColumnIfMissing(
  db: Client,
  sql: string,
  description: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  + ${description}`);
  } catch (err) {
    const msg = (err as Error).message;
    if (/duplicate column/i.test(msg)) {
      console.log(`  = ${description} (already present)`);
    } else {
      throw err;
    }
  }
}

interface CountByMarket {
  fr: number;
  us: number;
  row: number;
  total: number;
}

async function countByMarket(db: Client): Promise<CountByMarket> {
  const res = await db.execute(
    `SELECT target_market, COUNT(*) as c FROM leads GROUP BY target_market`,
  );
  const out: CountByMarket = { fr: 0, us: 0, row: 0, total: 0 };
  for (const row of res.rows) {
    const key = String(row.target_market) as 'fr' | 'us' | 'row';
    const n = Number(row.c ?? 0);
    out[key] = n;
    out.total += n;
  }
  return out;
}

export async function runMigration(): Promise<void> {
  loadEnv();

  console.log('Migration 001 — add target_market + language');
  console.log('');
  console.log('1/4  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(
    `     OK: ${backup.path} (${backup.leadsCount} leads, ${backup.outreachEventsCount} events)`,
  );

  const db = makeClient();

  console.log('\n2/4  ALTER TABLE leads');
  await addColumnIfMissing(
    db,
    `ALTER TABLE leads ADD COLUMN target_market TEXT NOT NULL DEFAULT 'us'`,
    'leads.target_market (NOT NULL default us)',
  );
  await addColumnIfMissing(
    db,
    `ALTER TABLE leads ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`,
    'leads.language (NOT NULL default en)',
  );

  console.log('\n     ALTER TABLE outreach_events');
  await addColumnIfMissing(
    db,
    `ALTER TABLE outreach_events ADD COLUMN template_language TEXT`,
    'outreach_events.template_language (nullable)',
  );

  console.log('\n3/4  Backfill target_market + language');
  // Use the same inference as the pipeline so UI and data-in agree.
  // We iterate rather than issuing a single-UPDATE-per-country so any future
  // widening of `inferMarketFromCountry` (e.g. new US-affiliated countries)
  // is reflected consistently.
  const rows = await db.execute(`SELECT id, country FROM leads`);
  let updated = 0;
  for (const row of rows.rows) {
    const id = Number(row.id);
    const country = row.country === null ? null : String(row.country);
    const market = inferMarketFromCountry(country);
    const lang = inferLanguageFromMarket(market);
    await db.execute({
      sql: `UPDATE leads SET target_market = ?, language = ?, updated_at = datetime('now') WHERE id = ?`,
      args: [market, lang, id],
    });
    updated++;
  }
  console.log(`     Updated ${updated} rows with explicit market/language.`);

  console.log('\n4/4  Final counts by target_market');
  const counts = await countByMarket(db);
  console.log(`     fr:  ${counts.fr}`);
  console.log(`     us:  ${counts.us}`);
  console.log(`     row: ${counts.row}`);
  console.log(`     ---`);
  console.log(`     total: ${counts.total}`);

  console.log('\nMigration 001 complete.');
  console.log(`Rollback path: tsx scripts/migrations/001-rollback.ts`);
  console.log(`Backup snapshot: ${backup.path}`);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runMigration().catch((err) => {
    console.error(`Migration FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
