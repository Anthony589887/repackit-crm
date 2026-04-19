// Rollback for migration 010 — drops template_id + template_language +
// the template_id index. Idempotent.
//
// Usage: tsx scripts/migrations/010-rollback.ts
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

async function dropColumnIfPresent(
  db: Client,
  sql: string,
  desc: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  - ${desc}`);
  } catch (err) {
    const msg = (err as Error).message;
    if (/no such column/i.test(msg)) {
      console.log(`  = ${desc} (already absent)`);
    } else {
      throw err;
    }
  }
}

export async function runRollback(): Promise<void> {
  loadEnv();
  console.log('Rollback 010 — drop template_id + template_language');
  console.log('');
  console.log('1/2  Safety backup before DROP ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path}`);
  const db = makeClient();

  console.log('\n2/2  DROP INDEX + COLUMNs');
  try {
    await db.execute(`DROP INDEX IF EXISTS idx_outreach_events_template_id`);
    console.log('  - idx_outreach_events_template_id');
  } catch (err) {
    console.log(`  = idx (could not drop: ${(err as Error).message})`);
  }
  await dropColumnIfPresent(
    db,
    `ALTER TABLE outreach_events DROP COLUMN template_id`,
    'outreach_events.template_id',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE outreach_events DROP COLUMN template_language`,
    'outreach_events.template_language',
  );

  console.log('\nRollback 010 complete.');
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
