// One-shot fix — reclass lead #288 (Colette Barry) from FR/fr to US/en.
// Picked up as a false positive during demi-batch 1 review: content is in
// English (Upwork-focused) but the query "coach business independant
// stratégie" + relevanceLanguage=fr pulled it anyway.
//
// Backup auto first; read-only AVANT/APRÈS printed for the audit trail.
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
  console.log('Migration 006 — reclassify Colette Barry (#288) -> US/EN');
  console.log('');

  console.log('1/3  Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`     OK: ${backup.path} (${backup.leadsCount} leads)`);

  const db = makeClient();

  const beforeRes = await db.execute(
    `SELECT id, channel_name, country, target_market, language, niche,
            outreach_status, notes
       FROM leads WHERE id = 288`,
  );
  const before = beforeRes.rows[0];
  if (!before) {
    console.log('     (warning: lead #288 not found — aborting)');
    return;
  }
  console.log('\n2/3  BEFORE');
  console.log(`       #${before.id} ${before.channel_name}  country=${before.country}`);
  console.log(`       target_market=${before.target_market}  language=${before.language}  niche=${before.niche}`);
  console.log(`       outreach_status=${before.outreach_status}`);
  console.log(`       notes=${before.notes ?? '(null)'}`);

  await db.execute({
    sql: `UPDATE leads
             SET target_market = 'us',
                 language = 'en',
                 notes = 'Reclasse en US/EN apres review demi-batch 1: contenu anglais (Upwork US-focused), faux positif relevanceLanguage=fr',
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`,
    args: [288],
  });

  const afterRes = await db.execute(
    `SELECT id, channel_name, country, target_market, language, niche,
            outreach_status, notes
       FROM leads WHERE id = 288`,
  );
  const after = afterRes.rows[0];
  console.log('\n3/3  AFTER');
  console.log(`       #${after.id} ${after.channel_name}  country=${after.country}`);
  console.log(`       target_market=${after.target_market}  language=${after.language}  niche=${after.niche}`);
  console.log(`       outreach_status=${after.outreach_status}`);
  console.log(`       notes=${after.notes ?? '(null)'}`);

  console.log('');
  console.log('Migration 006 complete.');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Migration FAILED: ${(err as Error).message}`);
  process.exit(1);
});
