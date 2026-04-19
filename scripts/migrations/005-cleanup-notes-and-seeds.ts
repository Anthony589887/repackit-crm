// Chantier 2.6.1 cleanup runner — two small data fixes:
//   FIX 1. Purge the 3 dev-seed leads (#1, #2, #3) -> outreach_status='dead'
//          with a plain note (no auto-flag prefix).
//   FIX 2. Strip the accidental leading ' | ' from inactive notes left behind
//          by migration 004's COALESCE-when-NULL concatenation bug.
//
// Read-only audit at the end prints a sample of 5 inactive notes so the
// result is visible without a second script.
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

async function main(): Promise<void> {
  loadEnv();
  console.log('Cleanup 005 — dev seeds + note prefix strip');
  console.log('');

  console.log('1/5  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  // ---- FIX 1 — dev seeds -------------------------------------------
  console.log('\n2/5  FIX 1 — purge dev seeds #1, #2, #3');
  const purge = await db.execute(
    `UPDATE leads
        SET outreach_status = 'dead',
            notes = 'Dev seed cleanup — fake test channel UC_test, no real YouTube data',
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id IN (1, 2, 3)`,
  );
  console.log(`     rows affected: ${Number(purge.rowsAffected ?? 0)}`);

  const purgeCheck = await db.execute(
    `SELECT id, channel_name, outreach_status, notes
       FROM leads WHERE id IN (1, 2, 3) ORDER BY id`,
  );
  for (const r of purgeCheck.rows) {
    console.log(
      `     #${r.id} ${String(r.channel_name).padEnd(22)} status=${r.outreach_status}  notes="${r.notes}"`,
    );
  }

  // ---- FIX 2 — strip leading ' | ' --------------------------------
  console.log('\n3/5  FIX 2 — strip leading " | " from inactive notes');
  const strip = await db.execute(
    `UPDATE leads
        SET notes = TRIM(SUBSTR(notes, 4)),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE outreach_status = 'inactive'
        AND notes LIKE ' | %'`,
  );
  console.log(`     rows affected: ${Number(strip.rowsAffected ?? 0)}`);

  // ---- Sample post-fix --------------------------------------------
  console.log('\n4/5  Sample 5 inactive leads post-fix');
  const sample = await db.execute(
    `SELECT id, channel_name, SUBSTR(notes, 1, 80) as notes_head
       FROM leads
      WHERE outreach_status = 'inactive'
      ORDER BY id
      LIMIT 5`,
  );
  for (const r of sample.rows) {
    console.log(
      `     #${String(r.id).padEnd(5)} ${String(r.channel_name).padEnd(36)} "${r.notes_head}"`,
    );
  }

  // ---- Sanity: ensure no inactive lead still starts with ' | ' ---
  console.log('\n5/5  Sanity check: any inactive notes still starting with " | " ?');
  const stragglers = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE outreach_status='inactive' AND notes LIKE ' | %'`,
  );
  const leftover = Number(stragglers.rows[0]?.c ?? 0);
  console.log(`     stragglers: ${leftover}`);
  if (leftover > 0) {
    console.log('     (unexpected — investigate)');
  }

  console.log('');
  console.log('Cleanup 005 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Cleanup FAILED: ${(err as Error).message}`);
  process.exit(1);
});
