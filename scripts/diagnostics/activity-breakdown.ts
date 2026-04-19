// Read-only: activity breakdown using the lib/activity.ts helpers (NOT
// SQLite's julianday — we hit a formatting edge case there).
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { getActivityStatus } from '../../lib/activity';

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
    `SELECT target_market, last_video_published_at FROM leads`,
  );
  // market -> status -> count
  const grid: Record<string, Record<string, number>> = {
    fr: { active: 0, semi_active: 0, inactive: 0, unknown: 0 },
    us: { active: 0, semi_active: 0, inactive: 0, unknown: 0 },
    row: { active: 0, semi_active: 0, inactive: 0, unknown: 0 },
  };
  for (const row of res.rows) {
    const market = String(row.target_market);
    const last =
      row.last_video_published_at === null
        ? null
        : String(row.last_video_published_at);
    const status = getActivityStatus(last);
    if (!grid[market]) {
      grid[market] = { active: 0, semi_active: 0, inactive: 0, unknown: 0 };
    }
    grid[market][status] = (grid[market][status] ?? 0) + 1;
  }

  console.log(
    `  ${'market'.padEnd(6)} ${'active'.padStart(8)} ${'semi_active'.padStart(12)} ${'inactive'.padStart(9)} ${'unknown'.padStart(9)}`,
  );
  let totAct = 0,
    totSemi = 0,
    totInact = 0,
    totUnk = 0;
  for (const m of ['fr', 'us', 'row']) {
    const g = grid[m];
    console.log(
      `  ${m.padEnd(6)} ${String(g.active).padStart(8)} ${String(g.semi_active).padStart(12)} ${String(g.inactive).padStart(9)} ${String(g.unknown).padStart(9)}`,
    );
    totAct += g.active;
    totSemi += g.semi_active;
    totInact += g.inactive;
    totUnk += g.unknown;
  }
  console.log(
    `  ${'TOTAL'.padEnd(6)} ${String(totAct).padStart(8)} ${String(totSemi).padStart(12)} ${String(totInact).padStart(9)} ${String(totUnk).padStart(9)}`,
  );
}

void main();
