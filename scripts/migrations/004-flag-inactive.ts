// Migration 004 — Chantier 2.6 step 5+6
//   1. Backup via runBackup()
//   2. Print the "unknown" leads (last_video_published_at IS NULL) for info
//   3. Bulk-flag inactives (>=90d since last video) as outreach_status='inactive'
//      with an auto-generated note. Excludes leads already in terminal states:
//      inactive / dead / converted / rejected.
//   4. Override the note for #254 (Flavien Lefour) with a custom 30-day follow-up.
//
// Idempotent: re-running won't re-flag already-inactive leads, and Flavien's
// custom note stays as long as #254 is already 'inactive' (the UPDATE runs
// unconditionally but just rewrites the same text).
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
  console.log('Migration 004 — flag inactive leads');
  console.log('');

  console.log('1/5  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  // ---- R3 : mini-rapport sur les 4 leads unknown ----
  console.log('\n2/5  Leads with last_video_published_at IS NULL (informational)');
  const unknowns = await db.execute(
    `SELECT id, channel_name, channel_url, country, target_market,
            subscribers, scraped_at
       FROM leads
      WHERE last_video_published_at IS NULL
      ORDER BY id`,
  );
  if (unknowns.rows.length === 0) {
    console.log('     (none)');
  } else {
    console.log(`     ${unknowns.rows.length} unknown lead(s) — left UNTOUCHED`);
    for (const row of unknowns.rows) {
      console.log(
        `     #${String(row.id).padEnd(5)} ${String(row.channel_name).padEnd(40)} ` +
          `country=${row.country === null ? '<null>' : String(row.country)} ` +
          `market=${row.target_market} subs=${row.subscribers}`,
      );
      console.log(`              url=${row.channel_url}`);
      console.log(`              scraped_at=${row.scraped_at}`);
    }
  }

  // ---- Étape 5 : bulk soft-delete inactives ----
  // Note concat: avoid the "leading ' | '" bug when the existing notes column
  // is NULL or ''. CASE picks the no-prefix vs append-with-separator branch.
  console.log('\n3/5  Bulk-flag inactive leads (>=90d, excluding terminal states)');
  const upd = await db.execute(
    `UPDATE leads
        SET outreach_status = 'inactive',
            notes = CASE
                      WHEN notes IS NULL OR notes = ''
                        THEN 'Auto-flagged inactive: derniere video il y a '
                             || CAST(julianday('now') - julianday(last_video_published_at) AS INTEGER)
                             || ' jours (seuil 90j strict)'
                      ELSE notes
                             || ' | Auto-flagged inactive: derniere video il y a '
                             || CAST(julianday('now') - julianday(last_video_published_at) AS INTEGER)
                             || ' jours (seuil 90j strict)'
                    END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE last_video_published_at IS NOT NULL
        AND julianday('now') - julianday(last_video_published_at) >= 90
        AND (outreach_status IS NULL OR outreach_status NOT IN
             ('inactive', 'dead', 'converted', 'rejected'))`,
  );
  const bulkAffected = Number(upd.rowsAffected ?? 0);
  console.log(`     rows affected: ${bulkAffected}`);

  // ---- Étape 5.b : post-update breakdown par target_market ----
  console.log('\n4/5  Post-update: inactives by target_market');
  const byMarket = await db.execute(
    `SELECT target_market, COUNT(*) as c
       FROM leads
      WHERE outreach_status = 'inactive'
      GROUP BY target_market
      ORDER BY target_market`,
  );
  let totalInactive = 0;
  for (const row of byMarket.rows) {
    const c = Number(row.c ?? 0);
    totalInactive += c;
    console.log(`     ${String(row.target_market).padEnd(5)} ${c}`);
  }
  console.log(`     ----- total inactive: ${totalInactive}`);

  // ---- Étape 6 : Flavien note custom ----
  console.log('\n5/5  Flavien #254 custom note override');
  const beforeRes = await db.execute(
    `SELECT id, channel_name, outreach_status, notes FROM leads WHERE id = 254`,
  );
  const before = beforeRes.rows[0];
  if (!before) {
    console.log('     (warning: lead #254 not found)');
  } else {
    console.log('     BEFORE:');
    console.log(`       #${before.id} ${before.channel_name}`);
    console.log(`       outreach_status=${before.outreach_status}`);
    console.log(`       notes=${before.notes ?? '(null)'}`);

    // Full replacement (no prefix, no COALESCE): Flavien gets a clean
    // single-sentence note. date('now','+30 days') is computed by SQLite so
    // we stay timezone-agnostic.
    await db.execute({
      sql: `UPDATE leads
               SET outreach_status = 'inactive',
                   notes = 'Inactive (145 jours sans video) MAIS niche immobilier confirmee. A revisiter le '
                        || date('now', '+30 days')
                        || ' pour verifier s''il a reposte. Si oui, reactiver.',
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`,
      args: [254],
    });

    const afterRes = await db.execute(
      `SELECT id, channel_name, outreach_status, notes FROM leads WHERE id = 254`,
    );
    const after = afterRes.rows[0];
    console.log('     AFTER:');
    console.log(`       #${after.id} ${after.channel_name}`);
    console.log(`       outreach_status=${after.outreach_status}`);
    console.log(`       notes=${after.notes ?? '(null)'}`);
  }

  console.log('');
  console.log('Migration 004 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
