// Read-only sanity check for Flavien Lefour (#254).
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { daysSinceLastVideo, getActivityStatus } from '../../lib/activity';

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
    `SELECT id, channel_name, subscribers, country, niche, outreach_status,
            last_video_published_at, last_video_check_at, videos_count_total, notes
       FROM leads WHERE id = 254`,
  );
  for (const row of res.rows) {
    const lv = row.last_video_published_at === null ? null : String(row.last_video_published_at);
    const days = daysSinceLastVideo(lv);
    const status = getActivityStatus(lv);
    console.log(`  #${row.id} ${row.channel_name}`);
    console.log(`    subs=${row.subscribers}  country=${row.country}  niche=${row.niche}`);
    console.log(`    outreach_status=${row.outreach_status}`);
    console.log(`    last_video_published_at=${lv}`);
    console.log(`    days_since=${days}  activity_status=${status}`);
    console.log(`    videos_count_total=${row.videos_count_total}`);
    console.log(`    notes=${row.notes ?? '(none)'}`);
  }
}
void main();
