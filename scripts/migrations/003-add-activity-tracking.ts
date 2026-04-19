// Migration 003 — add YouTube activity tracking columns to `leads`.
//
// Adds three nullable columns + one index:
//   - last_video_published_at   ISO date of the channel's most recent upload
//   - last_video_check_at       ISO date when we last fetched that info
//   - videos_count_total        snapshot of statistics.videoCount
//
// Columns are populated by the scrape pipeline (channelToLead) and by the
// one-off backfill script (scripts/backfill-activity.ts).
//
// Reversible via scripts/migrations/003-rollback.ts.
//
// Usage: tsx scripts/migrations/003-add-activity-tracking.ts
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

async function createIndexIfMissing(
  db: Client,
  sql: string,
  description: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  + ${description}`);
  } catch (err) {
    console.log(`  = ${description} (could not create: ${(err as Error).message})`);
  }
}

interface ActivitySnapshot {
  total: number;
  with_last_video: number;
  without_last_video: number;
}

async function snapshot(db: Client): Promise<ActivitySnapshot> {
  const totalRes = await db.execute(`SELECT COUNT(*) as c FROM leads`);
  const total = Number(totalRes.rows[0]?.c ?? 0);
  let with_last_video = 0;
  try {
    const res = await db.execute(
      `SELECT COUNT(*) as c FROM leads WHERE last_video_published_at IS NOT NULL`,
    );
    with_last_video = Number(res.rows[0]?.c ?? 0);
  } catch {
    // column doesn't exist yet
  }
  return { total, with_last_video, without_last_video: total - with_last_video };
}

function printSnapshot(label: string, s: ActivitySnapshot): void {
  console.log(`  ${label}`);
  console.log(`    total               : ${s.total}`);
  console.log(`    with_last_video     : ${s.with_last_video}`);
  console.log(`    without_last_video  : ${s.without_last_video}`);
}

export async function runMigration(): Promise<void> {
  loadEnv();
  console.log('Migration 003 — add activity tracking columns');
  console.log('');
  console.log('1/4  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  console.log('\n2/4  BEFORE migration');
  const before = await snapshot(db);
  printSnapshot('Activity state:', before);

  console.log('\n3/4  ALTER TABLE + index');
  await addColumnIfMissing(
    db,
    `ALTER TABLE leads ADD COLUMN last_video_published_at TEXT`,
    'leads.last_video_published_at',
  );
  await addColumnIfMissing(
    db,
    `ALTER TABLE leads ADD COLUMN last_video_check_at TEXT`,
    'leads.last_video_check_at',
  );
  await addColumnIfMissing(
    db,
    `ALTER TABLE leads ADD COLUMN videos_count_total INTEGER`,
    'leads.videos_count_total',
  );
  await createIndexIfMissing(
    db,
    `CREATE INDEX IF NOT EXISTS idx_leads_last_video_published ON leads(last_video_published_at)`,
    'idx_leads_last_video_published',
  );

  console.log('\n4/4  AFTER migration');
  const after = await snapshot(db);
  printSnapshot('Activity state:', after);

  console.log('\nMigration 003 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
  console.log(
    'Next step: npm run backfill:activity (consumes ~504 YouTube quota)',
  );
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runMigration().catch((err) => {
    console.error(`Migration FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
