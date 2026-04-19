// Read-only pre-migration diagnostic. Prints the current schemas of `leads`
// and `outreach_events`, the country distribution, and lists the FR leads.
//
// Usage: tsx scripts/diagnose-markets.ts
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

function loadEnv(): void {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [k, ...v] = trimmed.split('=');
    if (k && v.length) process.env[k.trim()] = v.join('=').trim();
  }
}

function makeClient(): Client {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url) throw new Error('TURSO_DATABASE_URL is not set');
  return createClient({ url, authToken });
}

async function main(): Promise<void> {
  loadEnv();
  const db = makeClient();

  console.log('=== 1. Schema: leads ===');
  const leadsSchema = await db.execute(`PRAGMA table_info(leads)`);
  for (const row of leadsSchema.rows) {
    console.log(
      `  ${String(row.cid).padStart(2)} ${String(row.name).padEnd(24)} ${String(row.type).padEnd(10)} ` +
        `notnull=${row.notnull}  dflt=${row.dflt_value === null ? 'NULL' : String(row.dflt_value)}`,
    );
  }

  console.log('\n=== 2. Schema: outreach_events ===');
  const eventsSchema = await db.execute(`PRAGMA table_info(outreach_events)`);
  for (const row of eventsSchema.rows) {
    console.log(
      `  ${String(row.cid).padStart(2)} ${String(row.name).padEnd(24)} ${String(row.type).padEnd(10)} ` +
        `notnull=${row.notnull}  dflt=${row.dflt_value === null ? 'NULL' : String(row.dflt_value)}`,
    );
  }

  console.log('\n=== 5. Counts by country ===');
  const byCountry = await db.execute(
    `SELECT country, COUNT(*) as c FROM leads GROUP BY country ORDER BY c DESC`,
  );
  for (const row of byCountry.rows) {
    const country = row.country === null ? '<null>' : String(row.country);
    console.log(`  ${country.padEnd(8)} ${row.c}`);
  }
  const total = await db.execute(`SELECT COUNT(*) as c FROM leads`);
  console.log(`  ---`);
  console.log(`  TOTAL    ${total.rows[0]?.c}`);

  console.log('\n=== 6. Leads with country=FR ===');
  const fr = await db.execute(
    `SELECT id, channel_name, country FROM leads WHERE country='FR' ORDER BY id`,
  );
  if (fr.rows.length === 0) {
    console.log('  (none)');
  } else {
    for (const row of fr.rows) {
      console.log(
        `  #${row.id}  ${String(row.channel_name).padEnd(40)} ${row.country}`,
      );
    }
  }
}

void main();
