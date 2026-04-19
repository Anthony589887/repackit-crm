// Backfill last_video_published_at + videos_count_total on every lead that
// has no activity data yet. Reads YOUTUBE_API_KEY from .env.local, 200ms
// between channels to stay polite, logs every 20 leads, per-lead errors
// are swallowed (total, not blocking).
//
// Cost: 2 YouTube quota units per lead.
// Usage: npm run backfill:activity
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { fetchLastVideoDate } from '../lib/youtube';
import { getActivityStatus } from '../lib/activity';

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

interface Candidate {
  id: number;
  channel_id: string;
  channel_name: string;
  target_market: string;
}

async function main(): Promise<void> {
  loadEnv();
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey || apiKey === 'placeholder_change_me') {
    console.error('YOUTUBE_API_KEY missing or placeholder.');
    process.exit(1);
  }
  const db = makeClient();

  // Candidates: leads with no last_video_published_at AND no last_video_check_at
  // (so reruns don't re-query channels we already tried).
  const res = await db.execute(
    `SELECT id, channel_id, channel_name, target_market
       FROM leads
      WHERE last_video_published_at IS NULL
        AND last_video_check_at IS NULL
      ORDER BY id ASC`,
  );
  const candidates: Candidate[] = res.rows.map((r) => ({
    id: Number(r.id),
    channel_id: String(r.channel_id),
    channel_name: String(r.channel_name),
    target_market: String(r.target_market),
  }));
  const count = candidates.length;
  const estQuota = count * 2;

  console.log(`Backfill candidates       : ${count}`);
  console.log(`Estimated quota cost      : ${estQuota} units`);
  console.log('');
  console.log('Starting backfill (200ms between leads)...');
  console.log('');

  let processed = 0;
  let withLastVideo = 0;
  let errors = 0;
  const byStatus: Record<string, number> = {
    active: 0,
    semi_active: 0,
    inactive: 0,
    unknown: 0,
  };

  for (const c of candidates) {
    processed++;
    try {
      const info = await fetchLastVideoDate(apiKey, c.channel_id);
      const nowIso = new Date().toISOString();
      await db.execute({
        sql: `UPDATE leads
                 SET last_video_published_at = ?,
                     last_video_check_at = ?,
                     videos_count_total = COALESCE(?, videos_count_total),
                     updated_at = datetime('now')
               WHERE id = ?`,
        args: [info.publishedAt, nowIso, info.videoCount, c.id],
      });
      if (info.publishedAt) withLastVideo++;
      const status = getActivityStatus(info.publishedAt);
      byStatus[status] = (byStatus[status] ?? 0) + 1;
    } catch (err) {
      errors++;
      console.log(
        `  [${processed}/${count}] #${c.id} ${c.channel_name} — ERROR ${(err as Error).message}`,
      );
    }
    if (processed % 20 === 0 || processed === count) {
      console.log(
        `  progress ${processed}/${count}  with_last_video=${withLastVideo}  errors=${errors}`,
      );
    }
    if (processed < count) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  console.log('');
  console.log('=== Backfill complete ===');
  console.log(`  Total processed           : ${processed}`);
  console.log(`  With last_video found     : ${withLastVideo}`);
  console.log(`  Errors                    : ${errors}`);
  console.log(`  Quota consumed (estimate) : ${processed * 2} units`);
  console.log('');
  console.log('  Distribution by activity status (fresh backfill only):');
  for (const [k, v] of Object.entries(byStatus)) {
    console.log(`    ${k.padEnd(14)} : ${v}`);
  }

  // Full-DB breakdown after the run — includes leads that had data already.
  console.log('');
  console.log('=== Global DB status × target_market ===');
  const br = await db.execute(
    `SELECT
       CASE
         WHEN last_video_published_at IS NULL THEN 'unknown'
         WHEN julianday('now') - julianday(last_video_published_at) < 30 THEN 'active'
         WHEN julianday('now') - julianday(last_video_published_at) < 90 THEN 'semi_active'
         ELSE 'inactive'
       END as status,
       target_market,
       COUNT(*) as c
     FROM leads
     GROUP BY status, target_market
     ORDER BY target_market, status`,
  );
  console.log(`  ${'market'.padEnd(6)} ${'status'.padEnd(12)} count`);
  for (const row of br.rows) {
    console.log(
      `  ${String(row.target_market).padEnd(6)} ${String(row.status).padEnd(12)} ${row.c}`,
    );
  }
}

main().catch((err) => {
  console.error(`Backfill FAILED: ${(err as Error).message}`);
  process.exit(1);
});
