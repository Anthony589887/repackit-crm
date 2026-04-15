import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createClient, type InValue } from '@libsql/client';

// Load .env.local
const env = fs.readFileSync('.env.local', 'utf8');
for (const line of env.split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

interface LocalRow {
  id: number;
  channel_id: string;
  channel_name: string;
  custom_url: string | null;
  channel_url: string;
  subscribers: number;
  total_views: number;
  video_count: number;
  country: string | null;
  niche: string;
  sub_niche: string | null;
  source_query: string | null;
  email: string | null;
  email_source: string | null;
  instagram_handle: string | null;
  instagram_url: string | null;
  instagram_source: string | null;
  linkedin_url: string | null;
  all_links: string | null;
  status: string;
  notes: string | null;
  contacted_at: string | null;
  responded_at: string | null;
  scraped_at: string;
  about_page_fetched: number;
  enriched_at: string | null;
  description_preview: string | null;
  created_at: string;
  updated_at: string;
}

async function main() {
  const dbPath = path.join(process.cwd(), 'data/leads.db');
  if (!fs.existsSync(dbPath)) {
    console.log('No local data/leads.db — nothing to migrate.');
    return;
  }

  const raw = execSync(`sqlite3 -json "${dbPath}" "SELECT * FROM leads"`, {
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024,
  });
  const rows: LocalRow[] = raw.trim() ? JSON.parse(raw) : [];
  console.log(`Found ${rows.length} leads in local data/leads.db`);

  if (rows.length === 0) {
    console.log('Nothing to migrate.');
    return;
  }

  const turso = createClient({
    url: process.env.TURSO_DATABASE_URL!,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });

  // Ensure table
  await turso.execute(`CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT UNIQUE NOT NULL,
    channel_name TEXT NOT NULL,
    custom_url TEXT,
    channel_url TEXT NOT NULL,
    subscribers INTEGER NOT NULL DEFAULT 0,
    total_views INTEGER NOT NULL DEFAULT 0,
    video_count INTEGER NOT NULL DEFAULT 0,
    country TEXT,
    niche TEXT NOT NULL,
    sub_niche TEXT,
    source_query TEXT,
    email TEXT,
    email_source TEXT,
    instagram_handle TEXT,
    instagram_url TEXT,
    instagram_source TEXT,
    linkedin_url TEXT,
    all_links TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    notes TEXT,
    contacted_at TEXT,
    responded_at TEXT,
    scraped_at TEXT NOT NULL,
    about_page_fetched INTEGER NOT NULL DEFAULT 0,
    enriched_at TEXT,
    description_preview TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const sql = `
    INSERT INTO leads (
      channel_id, channel_name, custom_url, channel_url, subscribers,
      total_views, video_count, country, niche, sub_niche, source_query,
      email, email_source, instagram_handle, instagram_url, instagram_source,
      linkedin_url, all_links, status, notes, contacted_at, responded_at,
      scraped_at, about_page_fetched, enriched_at, description_preview,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_id) DO NOTHING
  `;

  let inserted = 0;
  let skipped = 0;
  for (const r of rows) {
    const args: InValue[] = [
      r.channel_id,
      r.channel_name,
      r.custom_url,
      r.channel_url,
      r.subscribers,
      r.total_views,
      r.video_count,
      r.country,
      r.niche,
      r.sub_niche,
      r.source_query,
      r.email,
      r.email_source,
      r.instagram_handle,
      r.instagram_url,
      r.instagram_source,
      r.linkedin_url,
      r.all_links,
      r.status,
      r.notes,
      r.contacted_at,
      r.responded_at,
      r.scraped_at,
      r.about_page_fetched,
      r.enriched_at,
      r.description_preview,
      r.created_at,
      r.updated_at,
    ];
    try {
      const result = await turso.execute({ sql, args });
      if (result.rowsAffected > 0) inserted++;
      else skipped++;
    } catch (err) {
      console.error(`   ⚠️ Failed on ${r.channel_name}: ${(err as Error).message}`);
      skipped++;
    }
  }

  const count = await turso.execute('SELECT COUNT(*) as c FROM leads');
  console.log('');
  console.log(`✅ Migration complete`);
  console.log(`Inserted: ${inserted}`);
  console.log(`Skipped (already existed): ${skipped}`);
  console.log(`Total on Turso: ${Number(count.rows[0]?.c ?? 0)}`);
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
