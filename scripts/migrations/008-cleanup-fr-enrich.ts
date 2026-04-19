// Chantier post-Étape-E cleanup — 4 surgical actions on the FR bucket:
//   1. Purge placeholder/template/filename emails (tally.so, @domaine.com,
//      .png, schema.org junk, etc.)
//   2. Purge truncated IG handles (<4 chars, pure fragments like 'ion'/'ence')
//   3. Purge schema.org placeholder website_url (YouTube About parser bug)
//   4. Soft-delete legacy niche='test-cli' sandbox leads
//
// Backup first, then 4 UPDATEs, then verification queries.
//
// Note concat uses the correct CASE WHEN pattern (no leading ' | ' artifact,
// per the Chantier 2.6.1 fix).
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

// Helper: append " | <tag>" unless notes is NULL/empty, in which case
// just use <tag>. Avoids the Chantier 2.6.1 " | " leading prefix bug.
const notesConcat = (tag: string) =>
  `CASE WHEN notes IS NULL OR notes = '' THEN '${tag.replace(/'/g, "''")}' ELSE notes || ' | ${tag.replace(/'/g, "''")}' END`;

async function main(): Promise<void> {
  loadEnv();
  console.log('Migration 008 — post-enrich cleanup (FR)');
  console.log('');

  console.log('1/5  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  // ---- ACTION 1 — emails junk -------------------------------------
  console.log('\n2/5  ACTION 1 — purge junk emails');
  const emailPre = await db.execute(
    `SELECT id, channel_name, email FROM leads
      WHERE target_market='fr'
        AND (
          email LIKE '%@tally.so'
          OR email LIKE '%@domaine.com'
          OR email LIKE '%@example.%'
          OR email LIKE '%@email.com'
          OR email LIKE '%.png'
          OR email LIKE '%.jpg'
          OR email LIKE '%.gif'
          OR email LIKE '%@2x.%'
          OR email LIKE '%placeholder%'
          OR email LIKE '%@yourdomain%'
          OR email LIKE '%@yoursite%'
        )
      ORDER BY id`,
  );
  console.log(`     candidates: ${emailPre.rows.length}`);
  for (const r of emailPre.rows.slice(0, 5)) {
    console.log(
      `       #${r.id} ${String(r.channel_name).padEnd(34)} email=${r.email}`,
    );
  }
  if (emailPre.rows.length > 5) {
    console.log(`       ... (+${emailPre.rows.length - 5} more)`);
  }
  const emailRes = await db.execute(
    `UPDATE leads
        SET email = NULL,
            email_source = NULL,
            email_verified = NULL,
            email_verified_at = NULL,
            notes = ${notesConcat('Email purged: junk pattern (placeholder/template/filename)')},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr'
        AND (
          email LIKE '%@tally.so'
          OR email LIKE '%@domaine.com'
          OR email LIKE '%@example.%'
          OR email LIKE '%@email.com'
          OR email LIKE '%.png'
          OR email LIKE '%.jpg'
          OR email LIKE '%.gif'
          OR email LIKE '%@2x.%'
          OR email LIKE '%placeholder%'
          OR email LIKE '%@yourdomain%'
          OR email LIKE '%@yoursite%'
        )`,
  );
  console.log(`     rows affected: ${Number(emailRes.rowsAffected ?? 0)}`);

  // ---- ACTION 2 — IG handles truncated ----------------------------
  console.log('\n3/5  ACTION 2 — purge truncated IG handles');
  const igPre = await db.execute(
    `SELECT id, channel_name, instagram_handle FROM leads
      WHERE target_market='fr'
        AND instagram_handle IS NOT NULL
        AND (
          LENGTH(instagram_handle) < 4
          OR instagram_handle = 'https'
          OR instagram_handle = 'http'
          OR instagram_handle = 'www'
          OR instagram_handle IN ('itale','ion','ence','ation','tion','sion')
        )
      ORDER BY id`,
  );
  console.log(`     candidates: ${igPre.rows.length}`);
  for (const r of igPre.rows) {
    console.log(
      `       #${r.id} ${String(r.channel_name).padEnd(34)} handle=@${r.instagram_handle}`,
    );
  }
  const igRes = await db.execute(
    `UPDATE leads
        SET instagram_handle = NULL,
            instagram_url = NULL,
            instagram_source = NULL,
            notes = ${notesConcat('IG handle purged: fragment/truncated')},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr'
        AND instagram_handle IS NOT NULL
        AND (
          LENGTH(instagram_handle) < 4
          OR instagram_handle = 'https'
          OR instagram_handle = 'http'
          OR instagram_handle = 'www'
          OR instagram_handle IN ('itale','ion','ence','ation','tion','sion')
        )`,
  );
  console.log(`     rows affected: ${Number(igRes.rowsAffected ?? 0)}`);

  // ---- ACTION 3 — schema.org websites -----------------------------
  console.log('\n4/5  ACTION 3 — purge schema.org placeholder websites');
  const webPre = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND website_url IS NOT NULL
        AND website_url LIKE '%schema.org%'`,
  );
  console.log(`     candidates: ${webPre.rows[0]?.c ?? 0}`);
  const webRes = await db.execute(
    `UPDATE leads
        SET website_url = NULL,
            notes = ${notesConcat('Website purged: schema.org placeholder (parser bug)')},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr'
        AND website_url IS NOT NULL
        AND (
          website_url LIKE '%schema.org%'
          OR website_url LIKE 'http://schema.org%'
          OR website_url LIKE 'https://schema.org%'
        )`,
  );
  console.log(`     rows affected: ${Number(webRes.rowsAffected ?? 0)}`);

  // ---- ACTION 4 — test-cli sandbox soft-delete ---------------------
  console.log('\n5/5  ACTION 4 — soft-delete niche=test-cli sandbox leads');
  const testPre = await db.execute(
    `SELECT id, channel_name, outreach_status FROM leads
      WHERE target_market='fr'
        AND niche = 'test-cli'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead'))
      ORDER BY id`,
  );
  console.log(`     candidates: ${testPre.rows.length}`);
  for (const r of testPre.rows) {
    console.log(
      `       #${r.id} ${String(r.channel_name).padEnd(36)} status=${r.outreach_status ?? '(null)'}`,
    );
  }
  const testRes = await db.execute(
    `UPDATE leads
        SET outreach_status = 'dead',
            notes = ${notesConcat('Sandbox legacy: niche=test-cli, dev seed cleanup')},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr'
        AND niche = 'test-cli'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead'))`,
  );
  console.log(`     rows affected: ${Number(testRes.rowsAffected ?? 0)}`);

  // ---- Verification 1 — global counts -----------------------------
  console.log('\n=== Verification 1 — FR counts post-cleanup ===');
  const counts = await db.execute(
    `SELECT
       COUNT(*) as total_fr,
       SUM(CASE WHEN outreach_status IS NULL
                  OR outreach_status NOT IN ('dead','inactive','converted')
                  THEN 1 ELSE 0 END) as actifs,
       SUM(CASE WHEN email IS NOT NULL
                  AND (outreach_status IS NULL
                       OR outreach_status NOT IN ('dead','inactive','converted'))
                  THEN 1 ELSE 0 END) as actifs_with_email,
       SUM(CASE WHEN instagram_handle IS NOT NULL
                  AND (outreach_status IS NULL
                       OR outreach_status NOT IN ('dead','inactive','converted'))
                  THEN 1 ELSE 0 END) as actifs_with_ig,
       SUM(CASE WHEN website_url IS NOT NULL
                  AND (outreach_status IS NULL
                       OR outreach_status NOT IN ('dead','inactive','converted'))
                  THEN 1 ELSE 0 END) as actifs_with_website,
       SUM(CASE WHEN linkedin_url IS NOT NULL
                  AND (outreach_status IS NULL
                       OR outreach_status NOT IN ('dead','inactive','converted'))
                  THEN 1 ELSE 0 END) as actifs_with_linkedin
       FROM leads WHERE target_market='fr'`,
  );
  const c = counts.rows[0];
  console.log(`  total_fr             : ${c.total_fr}`);
  console.log(`  actifs               : ${c.actifs}`);
  console.log(`  actifs with email    : ${c.actifs_with_email}`);
  console.log(`  actifs with IG       : ${c.actifs_with_ig}`);
  console.log(`  actifs with website  : ${c.actifs_with_website}`);
  console.log(`  actifs with LinkedIn : ${c.actifs_with_linkedin}`);

  // ---- Verification 2 — niche distribution -------------------------
  console.log('\n=== Verification 2 — niche distribution (FR actifs) ===');
  const byNiche = await db.execute(
    `SELECT niche, COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY c DESC`,
  );
  for (const r of byNiche.rows) {
    console.log(`  ${String(r.niche).padEnd(20)} ${r.c}`);
  }

  // ---- Verification 3 — any junk leftover -------------------------
  console.log('\n=== Verification 3 — junk leftover (expect 0 rows) ===');
  const leftover = await db.execute(
    `SELECT id, channel_name, email, instagram_handle, website_url
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (
          email LIKE '%@tally%'
          OR email LIKE '%.png'
          OR email LIKE '%@domaine%'
          OR LENGTH(instagram_handle) < 4
          OR website_url LIKE '%schema.org%'
        )`,
  );
  console.log(`  leftover rows: ${leftover.rows.length}`);
  if (leftover.rows.length > 0) {
    for (const r of leftover.rows) {
      console.log(
        `    ⚠ #${r.id} ${r.channel_name}  email=${r.email}  ig=${r.instagram_handle}  web=${r.website_url}`,
      );
    }
  }

  console.log('');
  console.log('Migration 008 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
