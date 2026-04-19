// Re-extraction runner.
//
//   npm run re-extract -- [options]
//
// Re-validates the extracted contact fields (instagram_handle, website_url,
// email) of every existing lead against the hardened Phase-1/2 extractors,
// without making any external API call. Operates in dry-run mode by default;
// --apply / --apply-all writes back to Turso (and is gated on a fresh backup).
//
// See scripts/RE-EXTRACT-README.md for the full workflow and JSONL log format.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client, type InValue } from '@libsql/client';
import {
  classifyEmailChange,
  classifyHandleChange,
  classifyWebsiteChange,
  type ChangeField,
  type ChangeConfidence,
  type ClassifiedChange,
} from '../lib/extractors/re-extract-logic';
import { findRecentBackup, runBackup } from './backup-turso';

// ---------- env ----------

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

// ---------- CLI ----------

type Mode = 'dry-run' | 'apply' | 'apply-all';
type FieldFilter = 'instagram' | 'website' | 'email' | 'all';

interface CliOptions {
  mode: Mode;
  field: FieldFilter;
  leadId: number | null;
  verbose: boolean;
}

function parseCli(argv: string[]): CliOptions {
  let mode: Mode = 'dry-run';
  let field: FieldFilter = 'all';
  let leadId: number | null = null;
  let verbose = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--dry-run') mode = 'dry-run';
    else if (a === '--apply') mode = 'apply';
    else if (a === '--apply-all') mode = 'apply-all';
    else if (a === '--verbose') verbose = true;
    else if (a === '--field') {
      const v = argv[++i];
      if (v !== 'instagram' && v !== 'website' && v !== 'email' && v !== 'all') {
        throw new Error(`--field must be one of instagram|website|email|all (got "${v}")`);
      }
      field = v;
    } else if (a === '--lead-id') {
      const v = argv[++i];
      const n = Number(v);
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        throw new Error(`--lead-id must be an integer (got "${v}")`);
      }
      leadId = n;
    } else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return { mode, field, leadId, verbose };
}

function printHelp(): void {
  console.log(`Usage: npm run re-extract -- [options]

Options:
  --dry-run            (default) Analyze, log, write nothing.
  --apply              Apply auto-fix changes only (NULL out junk values,
                       replace junk handles with new extractor result).
  --apply-all          Apply auto-fix + probable-fix (do NOT touch ambigus).
  --field <field>      instagram | website | email | all (default: all)
  --lead-id <n>        Limit to a single lead (debug)
  --verbose            Print every change to stdout (else only summary).
  -h, --help           Show this help.`);
}

// ---------- types ----------

interface LeadRow {
  id: number;
  channel_name: string;
  instagram_handle: string | null;
  instagram_url: string | null;
  instagram_source: string | null;
  website_url: string | null;
  email: string | null;
  email_source: string | null;
  email_verified: string | null;
  email_verified_at: string | null;
  description_preview: string | null;
  all_links: string | null;
}

interface LogEntry {
  timestamp: string;
  lead_id: number;
  channel_name: string;
  field: ChangeField;
  old_value: string | null;
  new_value: string | null;
  reason: string;
  confidence: ChangeConfidence;
  applied: boolean;
  mode: Mode;
}

interface FieldStats {
  scanned: number;
  autoReplaced: number;
  autoNulled: number;
  probableChanged: number;
  ambigu: number;
  unchanged: number;
}

function emptyStats(): FieldStats {
  return {
    scanned: 0,
    autoReplaced: 0,
    autoNulled: 0,
    probableChanged: 0,
    ambigu: 0,
    unchanged: 0,
  };
}

// ---------- decide-to-apply ----------

function shouldApply(change: ClassifiedChange, mode: Mode): boolean {
  if (mode === 'dry-run') return false;
  if (change.unchanged) return false;
  if (change.confidence === 'auto') return true;
  if (change.confidence === 'probable') return mode === 'apply-all';
  return false; // ambigu
}

// ---------- DB writers ----------

async function applyHandleUpdate(
  client: Client,
  lead: LeadRow,
  newValue: string | null,
): Promise<void> {
  // The replacement always comes from re-extracting description_preview,
  // so source must reflect that origin. We deliberately overwrite any
  // prior 'about_page' / 'about_links' attribution to keep the audit
  // trail honest (the value we are storing now did not come from the
  // About page).
  const newSource: string | null = newValue !== null ? 'description' : null;
  const newUrl = newValue !== null ? `https://instagram.com/${newValue}` : null;
  await client.execute({
    sql: `UPDATE leads
            SET instagram_handle = ?,
                instagram_url    = ?,
                instagram_source = ?,
                updated_at       = datetime('now')
          WHERE id = ?`,
    args: [newValue, newUrl, newSource, lead.id],
  });
}

async function applyWebsiteUpdate(
  client: Client,
  lead: LeadRow,
  newValue: string | null,
): Promise<void> {
  await client.execute({
    sql: `UPDATE leads
            SET website_url = ?,
                updated_at  = datetime('now')
          WHERE id = ?`,
    args: [newValue, lead.id],
  });
}

async function applyEmailUpdate(
  client: Client,
  lead: LeadRow,
  newValue: string | null,
): Promise<void> {
  // Cascade-clear when nullifying so any later cron re-runs ZeroBounce
  // verification fresh on the next email we find.
  if (newValue === null) {
    await client.execute({
      sql: `UPDATE leads
              SET email             = NULL,
                  email_source      = NULL,
                  email_verified    = NULL,
                  email_verified_at = NULL,
                  updated_at        = datetime('now')
            WHERE id = ?`,
      args: [lead.id],
    });
  } else {
    await client.execute({
      sql: `UPDATE leads
              SET email      = ?,
                  updated_at = datetime('now')
            WHERE id = ?`,
      args: [newValue, lead.id],
    });
  }
}

// ---------- runner ----------

interface Summary {
  mode: Mode;
  backupPath: string | null;
  logPath: string;
  ig: FieldStats;
  web: FieldStats;
  email: FieldStats;
  writes: { applied: number; errors: number };
}

function newLogPath(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const ts = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return path.join(process.cwd(), 'data', `re-extraction-${ts}.jsonl`);
}

async function ensureBackupForApply(): Promise<string> {
  const ONE_HOUR_MS = 60 * 60 * 1000;
  const recent = findRecentBackup(ONE_HOUR_MS);
  if (recent) {
    console.log(
      `Backup OK (existing): ${recent.path} (${Math.round(recent.ageMs / 1000)}s old)`,
    );
    return recent.path;
  }
  console.log('No fresh backup (< 1h) found. Creating one before --apply...');
  const result = await runBackup();
  console.log(`Backup OK (created): ${result.path}`);
  console.log(`  leads:           ${result.leadsCount}`);
  console.log(`  outreach_events: ${result.outreachEventsCount}`);
  return result.path;
}

function recordChange(
  change: ClassifiedChange,
  stats: FieldStats,
  applied: boolean,
): void {
  stats.scanned++;
  if (change.unchanged) {
    if (change.confidence === 'ambigu') stats.ambigu++;
    else stats.unchanged++;
    return;
  }
  if (change.confidence === 'auto') {
    if (change.newValue === null) stats.autoNulled++;
    else stats.autoReplaced++;
  } else if (change.confidence === 'probable') {
    stats.probableChanged++;
  } else {
    stats.ambigu++;
  }
  void applied; // unused locally; the runner uses it for logging
}

async function run(opts: CliOptions): Promise<Summary> {
  loadEnv();

  // 1. Backup gate (only when writes are enabled).
  let backupPath: string | null = null;
  if (opts.mode !== 'dry-run') {
    try {
      backupPath = await ensureBackupForApply();
    } catch (err) {
      console.error(`Backup FAILED: ${(err as Error).message}`);
      console.error('ABORT: refusing to run --apply without a usable backup.');
      process.exit(1);
    }
  }

  const client = makeClient();
  const logPath = newLogPath();
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });

  // 2. Load leads.
  const where: string[] = [];
  const args: InValue[] = [];
  if (opts.leadId !== null) {
    where.push('id = ?');
    args.push(opts.leadId);
  }
  const sql = `SELECT id, channel_name, instagram_handle, instagram_url,
                      instagram_source, website_url, email, email_source,
                      email_verified, email_verified_at, description_preview,
                      all_links
                 FROM leads
                 ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY id`;
  const result = await client.execute({ sql, args });
  const leads = result.rows.map(
    (r): LeadRow => ({
      id: Number(r.id),
      channel_name: String(r.channel_name),
      instagram_handle: r.instagram_handle === null ? null : String(r.instagram_handle),
      instagram_url: r.instagram_url === null ? null : String(r.instagram_url),
      instagram_source: r.instagram_source === null ? null : String(r.instagram_source),
      website_url: r.website_url === null ? null : String(r.website_url),
      email: r.email === null ? null : String(r.email),
      email_source: r.email_source === null ? null : String(r.email_source),
      email_verified: r.email_verified === null ? null : String(r.email_verified),
      email_verified_at:
        r.email_verified_at === null ? null : String(r.email_verified_at),
      description_preview:
        r.description_preview === null ? null : String(r.description_preview),
      all_links: r.all_links === null ? null : String(r.all_links),
    }),
  );

  // 3. Iterate, classify, log, optionally write.
  const summary: Summary = {
    mode: opts.mode,
    backupPath,
    logPath,
    ig: emptyStats(),
    web: emptyStats(),
    email: emptyStats(),
    writes: { applied: 0, errors: 0 },
  };

  const wantField = (f: 'instagram' | 'website' | 'email'): boolean =>
    opts.field === 'all' || opts.field === f;

  for (const lead of leads) {
    // ---- Instagram ----
    if (wantField('instagram') && lead.instagram_handle !== null) {
      const change = classifyHandleChange(
        lead.instagram_handle,
        lead.description_preview,
      );
      const applied = shouldApply(change, opts.mode);
      recordChange(change, summary.ig, applied);
      logEntry(logStream, lead, change, applied, opts.mode);
      if (opts.verbose) printChange(lead, change, applied);
      if (applied) {
        try {
          await applyHandleUpdate(client, lead, change.newValue);
          summary.writes.applied++;
        } catch (err) {
          summary.writes.errors++;
          console.error(`UPDATE failed (lead ${lead.id} ig): ${(err as Error).message}`);
        }
      }
    }

    // ---- Website ----
    if (wantField('website') && lead.website_url !== null) {
      const change = classifyWebsiteChange(lead.website_url, lead.all_links);
      const applied = shouldApply(change, opts.mode);
      recordChange(change, summary.web, applied);
      logEntry(logStream, lead, change, applied, opts.mode);
      if (opts.verbose) printChange(lead, change, applied);
      if (applied) {
        try {
          await applyWebsiteUpdate(client, lead, change.newValue);
          summary.writes.applied++;
        } catch (err) {
          summary.writes.errors++;
          console.error(`UPDATE failed (lead ${lead.id} web): ${(err as Error).message}`);
        }
      }
    }

    // ---- Email ----
    if (wantField('email') && lead.email !== null) {
      const change = classifyEmailChange(lead.email);
      const applied = shouldApply(change, opts.mode);
      recordChange(change, summary.email, applied);
      logEntry(logStream, lead, change, applied, opts.mode);
      if (opts.verbose) printChange(lead, change, applied);
      if (applied) {
        try {
          await applyEmailUpdate(client, lead, change.newValue);
          summary.writes.applied++;
        } catch (err) {
          summary.writes.errors++;
          console.error(`UPDATE failed (lead ${lead.id} email): ${(err as Error).message}`);
        }
      }
    }
  }

  await new Promise<void>((resolve) => logStream.end(resolve));
  return summary;
}

function logEntry(
  stream: NodeJS.WritableStream,
  lead: LeadRow,
  change: ClassifiedChange,
  applied: boolean,
  mode: Mode,
): void {
  // Skip "unchanged + auto" entries from the JSONL by default — they would
  // dominate the file with low-signal rows. Keep "unchanged + ambigu" so
  // reviewers can find leads needing manual review.
  if (change.unchanged && change.confidence === 'auto') return;
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    lead_id: lead.id,
    channel_name: lead.channel_name,
    field: change.field,
    old_value: change.oldValue,
    new_value: change.newValue,
    reason: change.reason,
    confidence: change.confidence,
    applied,
    mode,
  };
  stream.write(JSON.stringify(entry) + '\n');
}

function printChange(lead: LeadRow, change: ClassifiedChange, applied: boolean): void {
  if (change.unchanged && change.confidence === 'auto') return;
  const flag = applied ? '[APPLIED]' : '[skip]';
  console.log(
    `  ${flag} lead=${lead.id} (${lead.channel_name}) ${change.field}: ${JSON.stringify(change.oldValue)} -> ${JSON.stringify(change.newValue)}  (${change.confidence}/${change.reason})`,
  );
}

// ---------- summary printing ----------

function printSummary(s: Summary): void {
  console.log('\n=== Re-extraction summary ===');
  console.log(`Mode: ${s.mode}`);
  console.log(`Backup: ${s.backupPath ?? '(skipped in dry-run)'}`);
  console.log(`Log: ${s.logPath}`);

  const blocks: { title: string; stats: FieldStats; replaceLabel: string }[] = [
    { title: 'Instagram handles', stats: s.ig, replaceLabel: 'replaced with new' },
    { title: 'Websites',          stats: s.web, replaceLabel: 'replaced from links' },
    { title: 'Emails',            stats: s.email, replaceLabel: 'cleared' },
  ];

  for (const b of blocks) {
    console.log(`\n${b.title}:`);
    console.log(`  Total scanned:           ${b.stats.scanned}`);
    if (b.title === 'Emails') {
      console.log(`  Auto-fix (old invalid):   ${b.stats.autoNulled}  -> ${b.replaceLabel}`);
    } else {
      console.log(`  Auto-fix (old invalid):   ${b.stats.autoReplaced + b.stats.autoNulled}`);
      console.log(`    -> ${b.replaceLabel.padEnd(22)} ${b.stats.autoReplaced}`);
      console.log(`    -> set to NULL:          ${b.stats.autoNulled}`);
      const probableLabel =
        s.mode === 'apply-all' ? '[applied: yes]' : '[applied: no]';
      console.log(`  Probable-fix (changed):    ${b.stats.probableChanged}  ${probableLabel}`);
      console.log(`  Ambigu (flagged review):   ${b.stats.ambigu}`);
    }
    console.log(`  Unchanged:                ${b.stats.unchanged}`);
  }

  console.log('\n=== DB writes ===');
  if (s.mode === 'dry-run') {
    console.log('In dry-run mode: 0 writes');
  } else {
    console.log(`Applied: ${s.writes.applied} updates, ${s.writes.errors} errors`);
  }

  console.log('\n=== Next step ===');
  console.log(`Review log:       head ${s.logPath} | jq`);
  console.log(`Filter ambigus:   jq 'select(.confidence=="ambigu")' ${s.logPath}`);
  console.log(`Filter probable:  jq 'select(.confidence=="probable")' ${s.logPath}`);
}

// ---------- entry point ----------

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    printHelp();
    process.exit(2);
  }
  const summary = await run(opts);
  printSummary(summary);
  process.exit(summary.writes.errors > 0 ? 1 : 0);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  void main();
}
