// Rollback for migration 002 — reverts the FR niche rename.
//
// Symmetric inverse of scripts/migrations/002-fr-niche-rename.ts:
//   saas (FR only) -> saas-founders
//
// NOT run automatically. Only fires when Serge executes it manually:
//   npm run migrate:002:rollback
//
// A fresh Turso backup is written before the UPDATE so the operation is
// reversible even after the rollback.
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

// Mirror of the RENAMES table in 002-fr-niche-rename.ts, with from/to
// swapped. Keep this list in sync if the forward migration grows.
const INVERSE: Array<{ from: string; to: string }> = [
  { from: 'saas', to: 'saas-founders' },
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

export async function runRollback(): Promise<void> {
  loadEnv();
  console.log('Rollback 002 — revert FR niche rename');
  console.log('');
  console.log('1/3  Safety backup before UPDATE ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path}`);

  const db = makeClient();

  console.log('\n2/3  BEFORE rollback');
  const before = await snapshot(db);
  printSnapshot('FR niche distribution:', before);

  let totalUpdated = 0;
  for (const { from, to } of INVERSE) {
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

  console.log('\n3/3  AFTER rollback');
  const after = await snapshot(db);
  printSnapshot('FR niche distribution:', after);

  console.log(`\nRollback 002 complete — ${totalUpdated} row(s) reverted.`);
  console.log(`Backup snapshot: ${backup.path}`);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runRollback()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`Rollback FAILED: ${(err as Error).message}`);
      process.exit(1);
    });
}
