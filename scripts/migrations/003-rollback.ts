// Rollback for migration 003 — drops the activity tracking columns + index.
// Backup is written first so the timestamps can be restored by file replay.
//
// Usage: tsx scripts/migrations/003-rollback.ts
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
  description: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  - ${description}`);
  } catch (err) {
    const msg = (err as Error).message;
    if (/no such column/i.test(msg)) {
      console.log(`  = ${description} (already absent)`);
    } else {
      throw err;
    }
  }
}

async function dropIndexIfPresent(
  db: Client,
  sql: string,
  description: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  - ${description}`);
  } catch (err) {
    console.log(`  = ${description} (could not drop: ${(err as Error).message})`);
  }
}

export async function runRollback(): Promise<void> {
  loadEnv();
  console.log('Rollback 003 — drop activity tracking columns');
  console.log('');
  console.log('1/2  Safety backup before DROP COLUMN ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path}`);

  const db = makeClient();

  console.log('\n2/2  DROP INDEX + COLUMN');
  await dropIndexIfPresent(
    db,
    `DROP INDEX IF EXISTS idx_leads_last_video_published`,
    'idx_leads_last_video_published',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE leads DROP COLUMN last_video_published_at`,
    'leads.last_video_published_at',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE leads DROP COLUMN last_video_check_at`,
    'leads.last_video_check_at',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE leads DROP COLUMN videos_count_total`,
    'leads.videos_count_total',
  );

  console.log('\nRollback 003 complete.');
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
