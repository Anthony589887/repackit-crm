// Migration 010 — add template tracking to outreach_events.
//
// Adds two columns + one index:
//   - template_id TEXT       (new — lets us group funnel metrics by template)
//   - template_language TEXT (idempotent; initDb already ALTERs this if
//                             the column is absent, but we run it again
//                             so the migration is self-contained)
//   - INDEX idx_outreach_events_template_id
//
// Note: numbered 010 because 007 is already used by cleanup-demi-batch-2.
// Reversible via scripts/migrations/010-rollback.ts.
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
  desc: string,
): Promise<void> {
  try {
    await db.execute(sql);
    console.log(`  + ${desc}`);
  } catch (err) {
    const msg = (err as Error).message;
    if (/duplicate column/i.test(msg)) {
      console.log(`  = ${desc} (already present)`);
    } else {
      throw err;
    }
  }
}

async function main(): Promise<void> {
  loadEnv();
  console.log('Migration 010 — add template_id + template_language to outreach_events');
  console.log('');

  console.log('1/4  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  console.log('\n2/4  ALTER TABLE outreach_events');
  await addColumnIfMissing(
    db,
    `ALTER TABLE outreach_events ADD COLUMN template_id TEXT`,
    'outreach_events.template_id',
  );
  await addColumnIfMissing(
    db,
    `ALTER TABLE outreach_events ADD COLUMN template_language TEXT`,
    'outreach_events.template_language',
  );

  console.log('\n3/4  CREATE INDEX');
  try {
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_outreach_events_template_id ON outreach_events(template_id)`,
    );
    console.log('  + idx_outreach_events_template_id');
  } catch (err) {
    console.log(`  = idx_outreach_events_template_id (could not create: ${(err as Error).message})`);
  }

  console.log('\n4/4  Post-migration counts');
  const total = await db.execute(
    `SELECT COUNT(*) as c FROM outreach_events`,
  );
  console.log(`  outreach_events total      : ${total.rows[0]?.c ?? 0}`);
  const withTemplate = await db.execute(
    `SELECT COUNT(*) as c FROM outreach_events WHERE template_id IS NOT NULL`,
  );
  console.log(`  events with template_id    : ${withTemplate.rows[0]?.c ?? 0}`);
  const withLang = await db.execute(
    `SELECT COUNT(*) as c FROM outreach_events WHERE template_language IS NOT NULL`,
  );
  console.log(`  events with template_language : ${withLang.rows[0]?.c ?? 0}`);

  console.log('');
  console.log('Migration 010 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
