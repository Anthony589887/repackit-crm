// Chantier 2.6.2 post demi-batch 2 cleanup — 5 leads to re-triage:
//   #330 RIVALDO ASSONMELE     -> dead (scam pattern: ALL-CAPS + money emoji)
//   #331 Owen Ecom             -> dead (dropshipping hype "10 000€/mois")
//   #343 Stéphane Olivier      -> dead (hors-cible: céréalier/agriculture bio)
//   #345 Amar FBA              -> niche reclass: sante-bien-etre -> ecommerce
//   #332 Puissance Digital     -> target_market reclass: fr -> row (country=AE)
//
// Backup first; AVANT/APRÈS print for audit.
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

async function printLeads(db: Client, label: string): Promise<void> {
  console.log(`\n     ${label}`);
  const res = await db.execute(
    `SELECT id, channel_name, outreach_status, target_market, niche,
            SUBSTR(notes, 1, 80) as notes_head
       FROM leads WHERE id IN (330, 331, 332, 343, 345)
       ORDER BY id`,
  );
  for (const r of res.rows) {
    console.log(
      `       #${r.id} ${String(r.channel_name).padEnd(40)} status=${String(r.outreach_status).padEnd(10)} market=${r.target_market} niche=${r.niche}`,
    );
    console.log(`              notes=${r.notes_head ?? '(null)'}`);
  }
}

async function main(): Promise<void> {
  loadEnv();
  console.log('Migration 007 — demi-batch 2 cleanup');
  console.log('');
  console.log('1/4  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  await printLeads(db, 'BEFORE:');

  console.log('\n2/4  Soft-delete #330, #331, #343 (scam / hors-cible)');
  await db.execute({
    sql: `UPDATE leads
            SET outreach_status='dead',
                notes='Cleanup demi-batch 2 review: scam/dropshipping low-quality (all-caps, emoji money, hype 10K€/mois)',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?`,
    args: [330],
  });
  await db.execute({
    sql: `UPDATE leads
            SET outreach_status='dead',
                notes='Cleanup demi-batch 2 review: dropshipping low-quality, hype "gagner 10 000€/mois"',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?`,
    args: [331],
  });
  await db.execute({
    sql: `UPDATE leads
            SET outreach_status='dead',
                notes='Cleanup demi-batch 2 review: hors-cible (céréalier/agriculture bio, pas ICP1 entrepreneur formateur)',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?`,
    args: [343],
  });
  console.log('     3 rows dead-flagged');

  console.log('\n3/4  Reclassement niche #345 (Amar FBA -> ecommerce)');
  await db.execute({
    sql: `UPDATE leads
            SET niche='ecommerce',
                sub_niche='amazon-fba-dropshipping',
                notes='Cleanup demi-batch 2 review: reclassement niche (taggé santé par la query "vendre programme nutrition" mais vraie niche = Amazon FBA)',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?`,
    args: [345],
  });
  console.log('     1 row reclassée (sante-bien-etre -> ecommerce)');

  console.log('\n3.b/4  Reclassement target_market #332 (Puissance Digital -> ROW)');
  await db.execute({
    sql: `UPDATE leads
            SET target_market='row',
                language='en',
                notes='Cleanup demi-batch 2 review: reclassé ROW car country=AE (Emirats), pas tier-1 anglophone. Description vide, à revisiter manuellement avant outreach.',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?`,
    args: [332],
  });
  console.log('     1 row reclassée (fr -> row)');

  await printLeads(db, 'AFTER:');

  console.log('\n4/4  Final FR counts');
  const totalFr = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE target_market='fr'`,
  );
  const activeFr = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))`,
  );
  console.log(`     Total FR              : ${totalFr.rows[0]?.c}`);
  console.log(`     Active FR (non-dead/inactive/converted) : ${activeFr.rows[0]?.c}`);

  console.log('');
  console.log('Migration 007 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
