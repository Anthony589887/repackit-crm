// Read-only: list the niche/sub_niche of all leads with target_market='fr'.
// Used to decide whether a migration step is needed.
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
  console.log('=== FR leads: niche / sub_niche distribution ===');
  const byNiche = await db.execute(
    `SELECT niche, sub_niche, COUNT(*) as c
       FROM leads
      WHERE target_market = 'fr'
      GROUP BY niche, sub_niche
      ORDER BY c DESC`,
  );
  for (const row of byNiche.rows) {
    const sub = row.sub_niche === null ? '<null>' : String(row.sub_niche);
    console.log(`  ${String(row.niche).padEnd(30)} ${sub.padEnd(30)} ${row.c}`);
  }
  console.log('');
  console.log('=== FR leads: full list ===');
  const list = await db.execute(
    `SELECT id, channel_name, niche, sub_niche FROM leads
      WHERE target_market='fr' ORDER BY id`,
  );
  for (const row of list.rows) {
    console.log(
      `  #${String(row.id).padEnd(4)} ${String(row.channel_name).padEnd(38)} niche=${String(row.niche).padEnd(22)} sub=${row.sub_niche === null ? '<null>' : String(row.sub_niche)}`,
    );
  }
}

void main();
