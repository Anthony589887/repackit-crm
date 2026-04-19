// Read-only: compute the scope of the enrichment step E.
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

  const q = `
    WHERE target_market='fr'
      AND (outreach_status IS NULL
           OR outreach_status NOT IN ('dead','inactive','converted'))
  `;

  const total = await db.execute(`SELECT COUNT(*) as c FROM leads ${q}`);
  const noEmail = await db.execute(
    `SELECT COUNT(*) as c FROM leads ${q} AND (email IS NULL OR email = '')`,
  );
  const notEnriched = await db.execute(
    `SELECT COUNT(*) as c FROM leads ${q} AND enriched_at IS NULL`,
  );
  const eitherMissing = await db.execute(
    `SELECT COUNT(*) as c FROM leads ${q}
       AND ((email IS NULL OR email = '') OR enriched_at IS NULL)`,
  );

  console.log('FR actifs scope');
  console.log(`  total active FR         : ${total.rows[0].c}`);
  console.log(`  no email yet            : ${noEmail.rows[0].c}`);
  console.log(`  never enriched          : ${notEnriched.rows[0].c}`);
  console.log(`  missing email OR enrich : ${eitherMissing.rows[0].c}`);

  // Show the breakdown getUnenrichedLeads would pick (matches the CLI path):
  // email IS NULL AND (about=0 OR (IG & bio=0) OR (web & web=0))
  const cliMatch = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (email IS NULL OR email = '')
        AND (
          about_page_fetched = 0
          OR (instagram_handle IS NOT NULL AND instagram_handle != '' AND ig_bio_fetched = 0)
          OR (website_url IS NOT NULL AND website_url != '' AND website_fetched = 0)
        )`,
  );
  console.log(`  CLI getUnenrichedLeads (FR-scoped equiv) : ${cliMatch.rows[0].c}`);
}
void main();
