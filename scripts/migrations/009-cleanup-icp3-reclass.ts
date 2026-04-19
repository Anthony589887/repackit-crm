// Post-classify cleanup for the 11 FR leads Haiku reclassed icp1 -> icp3:
//   10 leads -> outreach_status='dead' (passion/education creators, hors-cible)
//   #350 Donald Programmeur -> monitoring note (saas niche intéressante,
//                              à revisiter si pivot vers produit payant)
//
// Note concat uses the Chantier-2.6.1 CASE WHEN pattern so we never leak a
// leading ' | ' when notes was NULL.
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

const DEAD_IDS = [264, 302, 306, 307, 308, 309, 310, 315, 317, 323];
const MONITOR_ID = 350;

const DEAD_TAG =
  'Reclassé ICP3 par Haiku: créateur passion/éducation, pas de business à packager. Hors cible RepackIt.';
const MONITOR_TAG =
  'Reclassé ICP3 par Haiku (tutos saas educational). Garder en monitoring : niche saas intéressante, à revisiter dans 1-2 mois si pivot vers paid product.';

async function main(): Promise<void> {
  loadEnv();
  console.log('Migration 009 — ICP3 reclass cleanup (10 dead + 1 monitoring)');
  console.log('');

  console.log('1/4  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  // ---- Action 1 — bulk dead ----
  console.log('\n2/4  ACTION 1 — soft-delete 10 ICP3 hors-cible');
  const placeholders = DEAD_IDS.map(() => '?').join(',');
  const deadRes = await db.execute({
    sql: `UPDATE leads
             SET outreach_status = 'dead',
                 notes = CASE
                           WHEN notes IS NULL OR notes = ''
                             THEN ?
                           ELSE notes || ' | ' || ?
                         END,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id IN (${placeholders})`,
    args: [DEAD_TAG, DEAD_TAG, ...DEAD_IDS],
  });
  console.log(`     rows affected: ${Number(deadRes.rowsAffected ?? 0)}`);

  // ---- Action 2 — monitoring #350 ----
  console.log('\n3/4  ACTION 2 — monitoring note on #350 Donald Programmeur');
  const monRes = await db.execute({
    sql: `UPDATE leads
             SET notes = CASE
                           WHEN notes IS NULL OR notes = ''
                             THEN ?
                           ELSE notes || ' | ' || ?
                         END,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`,
    args: [MONITOR_TAG, MONITOR_TAG, MONITOR_ID],
  });
  console.log(`     rows affected: ${Number(monRes.rowsAffected ?? 0)}`);

  // ---- Verification of the 11 touched rows ----
  console.log('\n4/4  Verification (11 touched rows)');
  const check = await db.execute(
    `SELECT id, channel_name, outreach_status, icp,
            SUBSTR(notes, 1, 90) as notes_head
       FROM leads
      WHERE id IN (${[...DEAD_IDS, MONITOR_ID].map(() => '?').join(',')})
      ORDER BY id`,
    [...DEAD_IDS, MONITOR_ID] as unknown as string[],
  );
  for (const r of check.rows) {
    console.log(
      `  #${String(r.id).padEnd(5)} ${String(r.channel_name).padEnd(38)} status=${String(r.outreach_status).padEnd(10)} icp=${r.icp}`,
    );
    console.log(`         notes="${r.notes_head}..."`);
  }

  // ---- Global FR state ----
  console.log('\n=== Final FR state ===');
  const state = await db.execute(
    `SELECT
       COUNT(*) as total_fr,
       SUM(CASE WHEN outreach_status IS NULL
                  OR outreach_status NOT IN ('dead','inactive','converted')
                  THEN 1 ELSE 0 END) as actifs,
       SUM(CASE WHEN icp = 'icp1'
                  AND (outreach_status IS NULL
                       OR outreach_status NOT IN ('dead','inactive','converted'))
                  THEN 1 ELSE 0 END) as actifs_icp1,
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
  const s = state.rows[0];
  console.log(`  total FR              : ${s.total_fr}`);
  console.log(`  actifs                : ${s.actifs}`);
  console.log(`  actifs ICP1 (cible)   : ${s.actifs_icp1}`);
  console.log(`  actifs with email     : ${s.actifs_with_email}`);
  console.log(`  actifs with IG        : ${s.actifs_with_ig}`);
  console.log(`  actifs with website   : ${s.actifs_with_website}`);
  console.log(`  actifs with LinkedIn  : ${s.actifs_with_linkedin}`);

  // ---- Niche distribution ----
  console.log('\n=== Niche distribution — FR ICP1 actifs ===');
  const niches = await db.execute(
    `SELECT niche, COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY c DESC`,
  );
  for (const r of niches.rows) {
    console.log(`  ${String(r.niche).padEnd(20)} ${r.c}`);
  }

  // ---- Top 20 with IG ----
  console.log('\n=== Top 20 FR ICP1 actifs avec IG (priorité outreach) ===');
  const top = await db.execute(
    `SELECT id, channel_name, subscribers, niche, sub_niche, instagram_handle
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND instagram_handle IS NOT NULL
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))
      ORDER BY subscribers DESC
      LIMIT 20`,
  );
  console.log(
    `  ${'id'.padEnd(5)} ${'channel'.padEnd(40)} ${'subs'.padStart(8)}  ${'niche'.padEnd(18)} ${'sub_niche'.padEnd(32)} ig`,
  );
  for (const r of top.rows) {
    const subs = Number(r.subscribers);
    const subsLabel = subs >= 1000 ? `${(subs / 1000).toFixed(1)}K` : `${subs}`;
    console.log(
      `  #${String(r.id).padEnd(4)} ${String(r.channel_name).padEnd(40)} ${subsLabel.padStart(8)}  ${String(r.niche).padEnd(18)} ${String(r.sub_niche ?? '(null)').padEnd(32)} @${r.instagram_handle}`,
    );
  }

  console.log('');
  console.log(`Migration 009 complete.`);
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
