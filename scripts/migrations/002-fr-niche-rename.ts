// Migration 002 — realign FR leads' `niche` column with the FR-native
// taxonomy from Chantier 2.5.
//
// Mapping (only applied to leads where target_market='fr'):
//   saas-founders   -> saas
//
// Legacy test-cli and ecommerce niches are left as-is:
//   test-cli       : sandbox data, no FR category maps to this label
//   ecommerce      : already matches the new FR `ecommerce-amazon-fba-fr`
//                    category's niche string
//
// Idempotent: running twice only affects rows on the first pass.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { runBackup } from '../backup-turso';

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

const RENAMES: Array<{ from: string; to: string }> = [
  { from: 'saas-founders', to: 'saas' },
];

async function snapshot(db: Client): Promise<Record<string, number>> {
  const res = await db.execute(
    `SELECT niche, COUNT(*) as c FROM leads WHERE target_market='fr' GROUP BY niche`,
  );
  const out: Record<string, number> = {};
  for (const row of res.rows) out[String(row.niche)] = Number(row.c);
  return out;
}

function printSnapshot(label: string, s: Record<string, number>): void {
  console.log(`  ${label}`);
  for (const [k, v] of Object.entries(s).sort()) {
    console.log(`    ${k.padEnd(25)} ${v}`);
  }
}

export async function runMigration(): Promise<void> {
  loadEnv();
  console.log('Migration 002 — FR niche rename');
  console.log('');
  console.log('1/3  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  console.log('\n2/3  BEFORE migration');
  const before = await snapshot(db);
  printSnapshot('FR niche distribution:', before);

  let totalUpdated = 0;
  for (const { from, to } of RENAMES) {
    const res = await db.execute({
      sql: `UPDATE leads
              SET niche = ?, updated_at = datetime('now')
            WHERE target_market = 'fr' AND niche = ?`,
      args: [to, from],
    });
    const n = Number(res.rowsAffected ?? 0);
    console.log(`     ${from} -> ${to}: ${n} row(s) updated`);
    totalUpdated += n;
  }

  console.log('\n3/3  AFTER migration');
  const after = await snapshot(db);
  printSnapshot('FR niche distribution:', after);

  console.log(`\nMigration 002 complete — ${totalUpdated} row(s) renamed.`);
  console.log(`Backup snapshot: ${backup.path}`);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runMigration().catch((err) => {
    console.error(`Migration FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
