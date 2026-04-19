// Rollback for migration 001. Drops the columns added by
// scripts/migrations/001-add-target-market.ts. Idempotent: if a column is
// already absent the error is swallowed.
//
// Usage: tsx scripts/migrations/001-rollback.ts
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { runBackup } from '../backup-turso';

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

export async function runRollback(): Promise<void> {
  loadEnv();
  console.log('Rollback 001 — drop target_market + language columns');
  console.log('');
  console.log('1/2  Safety backup before DROP COLUMN ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path}`);

  const db = makeClient();

  console.log('\n2/2  ALTER TABLE ... DROP COLUMN');
  await dropColumnIfPresent(
    db,
    `ALTER TABLE leads DROP COLUMN target_market`,
    'leads.target_market',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE leads DROP COLUMN language`,
    'leads.language',
  );
  await dropColumnIfPresent(
    db,
    `ALTER TABLE outreach_events DROP COLUMN template_language`,
    'outreach_events.template_language',
  );

  console.log('\nRollback 001 complete.');
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runRollback().catch((err) => {
    console.error(`Rollback FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
