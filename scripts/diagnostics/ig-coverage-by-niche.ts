// Read-only: IG coverage by niche for FR ICP1 actifs.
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
  const res = await db.execute(
    `SELECT
       niche,
       COUNT(*) as total,
       SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as with_ig,
       ROUND(100.0 * SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 0) as pct_ig
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche
      ORDER BY pct_ig DESC`,
  );
  console.log(`  ${'niche'.padEnd(18)} ${'total'.padStart(6)} ${'with_ig'.padStart(8)} ${'pct'.padStart(5)}`);
  console.log(`  ${'-'.repeat(18)} ${'-'.repeat(6)} ${'-'.repeat(8)} ${'-'.repeat(5)}`);
  for (const r of res.rows) {
    console.log(
      `  ${String(r.niche).padEnd(18)} ${String(r.total).padStart(6)} ${String(r.with_ig).padStart(8)} ${String(r.pct_ig).padStart(4)}%`,
    );
  }
}
void main();
