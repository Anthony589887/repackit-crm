// Read-only report for demi-batch 1 (Chantier 2.6 step D).
// Runs after the 4 FR ICP1 scrapes; pulls counts + 5-lead samples per niche.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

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

const NICHES = ['formation', 'coaching', 'marketing', 'freelance'];

async function main() {
  loadEnv();
  const db = makeClient();

  console.log('=== 1. Total FR leads (reference) ===');
  const totalFr = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE target_market='fr'`,
  );
  console.log(`  total FR leads: ${totalFr.rows[0]?.c}`);

  console.log('\n=== 2. FR leads inserted in last 30 min (this batch) ===');
  const justIn = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND julianday(scraped_at) >= julianday(datetime('now','-30 minutes'))`,
  );
  console.log(`  inserted this batch: ${justIn.rows[0]?.c}`);

  console.log('\n=== 3. New FR leads by niche ===');
  const byNiche = await db.execute(
    `SELECT niche, COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND julianday(scraped_at) >= julianday(datetime('now','-30 minutes'))
      GROUP BY niche
      ORDER BY c DESC`,
  );
  for (const r of byNiche.rows) {
    console.log(`  ${String(r.niche).padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 4. Activity status of new FR leads (expect 0 inactive) ===');
  const byStatus = await db.execute(
    `SELECT
       CASE
         WHEN last_video_published_at IS NULL THEN 'unknown'
         WHEN julianday('now') - julianday(last_video_published_at) < 30 THEN 'active'
         WHEN julianday('now') - julianday(last_video_published_at) < 90 THEN 'semi_active'
         ELSE 'inactive'
       END as status,
       COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND julianday(scraped_at) >= julianday(datetime('now','-30 minutes'))
      GROUP BY status
      ORDER BY status`,
  );
  for (const r of byStatus.rows) {
    console.log(`  ${String(r.status).padEnd(14)} ${r.c}`);
  }

  // ---- Samples per niche ----
  for (const niche of NICHES) {
    console.log(`\n=== 5. Sample — niche=${niche} (5 most recent) ===`);
    const sample = await db.execute({
      sql: `SELECT id, channel_name, subscribers, country, niche, sub_niche,
                   source_query, last_video_published_at,
                   SUBSTR(description_preview, 1, 150) as desc_preview
              FROM leads
             WHERE target_market='fr'
               AND niche = ?
               AND julianday(scraped_at) >= julianday(datetime('now','-30 minutes'))
             ORDER BY id DESC LIMIT 5`,
      args: [niche],
    });
    if (sample.rows.length === 0) {
      console.log('  (no rows)');
      continue;
    }
    const sep = '  ' + '-'.repeat(110);
    for (const row of sample.rows) {
      console.log(sep);
      console.log(
        `  #${String(row.id).padEnd(5)} ${String(row.channel_name).padEnd(42)} ${String(row.subscribers).padStart(8)} subs  country=${row.country ?? '<null>'}`,
      );
      console.log(
        `         niche=${row.niche}  sub=${row.sub_niche ?? '<null>'}  last_vid=${row.last_video_published_at ?? '<null>'}`,
      );
      console.log(`         q="${row.source_query}"`);
      const dp =
        row.desc_preview === null ? '<null>' : String(row.desc_preview);
      console.log(`         desc="${dp.replace(/\s+/g, ' ').slice(0, 120)}"`);
    }
    console.log(sep);
  }
}

void main();
