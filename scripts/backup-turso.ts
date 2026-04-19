// Turso JSON-snapshot backup. Used as a safety net before any destructive
// re-extraction (see scripts/re-extract.ts).
//
// Format:
//   data/backups/leads-YYYYMMDD-HHMMSS.json
//   {
//     timestamp: ISO UTC,
//     counts: { leads, outreach_events },
//     leads: [ ...full rows... ],
//     outreach_events: [ ...full rows... ]
//   }
//
// Standalone:    npm run backup-turso
// Programmatic:  import { runBackup, findRecentBackup } from './backup-turso'
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

const BACKUP_DIR = path.join(process.cwd(), 'data', 'backups');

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

function timestampForFilename(d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

export interface BackupResult {
  path: string;
  leadsCount: number;
  outreachEventsCount: number;
  bytes: number;
}

export async function runBackup(): Promise<BackupResult> {
  loadEnv();
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }

  const client = makeClient();
  const leadsResult = await client.execute('SELECT * FROM leads');
  const eventsResult = await client.execute('SELECT * FROM outreach_events');

  // libsql Row objects are plain dicts already, but iterate to drop the
  // proxy and produce clean JSON.
  const leads = leadsResult.rows.map((r) => ({ ...r }));
  const events = eventsResult.rows.map((r) => ({ ...r }));

  const payload = {
    timestamp: new Date().toISOString(),
    counts: { leads: leads.length, outreach_events: events.length },
    leads,
    outreach_events: events,
  };

  const filename = `leads-${timestampForFilename()}.json`;
  const filePath = path.join(BACKUP_DIR, filename);
  const json = JSON.stringify(payload, null, 2);
  fs.writeFileSync(filePath, json, 'utf8');
  const stat = fs.statSync(filePath);
  return {
    path: filePath,
    leadsCount: leads.length,
    outreachEventsCount: events.length,
    bytes: stat.size,
  };
}

// Returns the most recent backup file in BACKUP_DIR, or null if none.
export function findRecentBackup(maxAgeMs: number): { path: string; ageMs: number } | null {
  if (!fs.existsSync(BACKUP_DIR)) return null;
  const candidates = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith('leads-') && f.endsWith('.json'))
    .map((f) => {
      const full = path.join(BACKUP_DIR, f);
      return { path: full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (candidates.length === 0) return null;
  const best = candidates[0]!;
  const ageMs = Date.now() - best.mtimeMs;
  if (ageMs > maxAgeMs) return null;
  return { path: best.path, ageMs };
}

async function main(): Promise<void> {
  try {
    const result = await runBackup();
    const sizeKb = (result.bytes / 1024).toFixed(1);
    console.log(`Backup OK: ${result.path}`);
    console.log(`  leads:           ${result.leadsCount}`);
    console.log(`  outreach_events: ${result.outreachEventsCount}`);
    console.log(`  size:            ${sizeKb} KB`);
    process.exit(0);
  } catch (err) {
    console.error(`Backup FAILED: ${(err as Error).message}`);
    process.exit(1);
  }
}

// ESM entrypoint check
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  void main();
}
