// Read-only: breakdown of FR-active leads' enrichment sources + top 10
// multi-channel reachable leads. Run after scripts/enrich-fr-active.ts.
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

async function main() {
  loadEnv();
  const db = makeClient();

  const baseWhere = `
    WHERE target_market='fr'
      AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
  `;

  console.log('=== 1. Coverage ===');
  const cov = await db.execute(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) as with_email,
       SUM(CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 1 ELSE 0 END) as with_ig,
       SUM(CASE WHEN linkedin_url IS NOT NULL AND linkedin_url != '' THEN 1 ELSE 0 END) as with_linkedin,
       SUM(CASE WHEN website_url IS NOT NULL AND website_url != '' THEN 1 ELSE 0 END) as with_website,
       SUM(CASE WHEN enriched_at IS NOT NULL THEN 1 ELSE 0 END) as enriched
       FROM leads ${baseWhere}`,
  );
  const c = cov.rows[0];
  const total = Number(c.total);
  const pct = (n: number) => `${((n / total) * 100).toFixed(0)}%`;
  console.log(`  total FR actifs : ${total}`);
  console.log(`  with email      : ${c.with_email}  (${pct(Number(c.with_email))})`);
  console.log(`  with IG         : ${c.with_ig}  (${pct(Number(c.with_ig))})`);
  console.log(`  with LinkedIn   : ${c.with_linkedin}  (${pct(Number(c.with_linkedin))})`);
  console.log(`  with website    : ${c.with_website}  (${pct(Number(c.with_website))})`);
  console.log(`  enriched_at set : ${c.enriched}`);

  console.log('\n=== 2. Email source breakdown ===');
  const bySource = await db.execute(
    `SELECT email_source, COUNT(*) as c FROM leads ${baseWhere}
      AND email IS NOT NULL AND email != ''
      GROUP BY email_source ORDER BY c DESC`,
  );
  for (const r of bySource.rows) {
    console.log(`  ${String(r.email_source ?? '(null)').padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 3. IG source breakdown ===');
  const byIgSource = await db.execute(
    `SELECT instagram_source, COUNT(*) as c FROM leads ${baseWhere}
      AND instagram_handle IS NOT NULL AND instagram_handle != ''
      GROUP BY instagram_source ORDER BY c DESC`,
  );
  for (const r of byIgSource.rows) {
    console.log(`  ${String(r.instagram_source ?? '(null)').padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 4. Email verification status (for stored emails) ===');
  const byVerify = await db.execute(
    `SELECT COALESCE(email_verified, '(not verified)') as v, COUNT(*) as c
       FROM leads ${baseWhere}
       AND email IS NOT NULL AND email != ''
      GROUP BY v ORDER BY c DESC`,
  );
  for (const r of byVerify.rows) {
    console.log(`  ${String(r.v).padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 5. Top 10 most-reachable FR leads (multi-channel) ===');
  const top = await db.execute(
    `SELECT
       id, channel_name, subscribers, niche,
       CASE WHEN email IS NOT NULL AND email != '' THEN 'Y' ELSE '-' END as e,
       CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 'Y' ELSE '-' END as i,
       CASE WHEN linkedin_url IS NOT NULL AND linkedin_url != '' THEN 'Y' ELSE '-' END as l,
       CASE WHEN website_url IS NOT NULL AND website_url != '' THEN 'Y' ELSE '-' END as w
       FROM leads ${baseWhere}
     ORDER BY
       (CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) +
       (CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 1 ELSE 0 END) +
       (CASE WHEN linkedin_url IS NOT NULL AND linkedin_url != '' THEN 1 ELSE 0 END) +
       (CASE WHEN website_url IS NOT NULL AND website_url != '' THEN 1 ELSE 0 END) DESC,
       subscribers DESC
     LIMIT 10`,
  );
  console.log(
    `  ${'id'.padEnd(5)} ${'channel'.padEnd(40)} ${'subs'.padStart(8)}  e i l w  ${'niche'.padEnd(18)}`,
  );
  for (const r of top.rows) {
    console.log(
      `  #${String(r.id).padEnd(4)} ${String(r.channel_name).padEnd(40)} ${String(r.subscribers).padStart(8)}  ${r.e} ${r.i} ${r.l} ${r.w}  ${String(r.niche).padEnd(18)}`,
    );
  }

  console.log('\n=== 6. Coverage by niche ===');
  const byNiche = await db.execute(
    `SELECT niche,
            COUNT(*) as total,
            SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) as with_email,
            SUM(CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 1 ELSE 0 END) as with_ig
       FROM leads ${baseWhere}
      GROUP BY niche ORDER BY total DESC`,
  );
  console.log(`  ${'niche'.padEnd(18)} ${'total'.padStart(6)} ${'email'.padStart(6)} ${'IG'.padStart(5)}`);
  for (const r of byNiche.rows) {
    console.log(
      `  ${String(r.niche).padEnd(18)} ${String(r.total).padStart(6)} ${String(r.with_email).padStart(6)} ${String(r.with_ig).padStart(5)}`,
    );
  }
}

void main();
