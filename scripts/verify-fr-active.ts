// Verify FR-active leads' emails via ZeroBounce.
// Scope: target_market='fr' + active (not dead/inactive/converted) +
//        email present + email_verified IS NULL OR IN ('unknown','catch-all').
//
// The stock CLI verify-emails path is global (ORDER BY subs DESC) and only
// picks email_verified IS NULL, so it would miss the 'unknown' re-check and
// potentially hit US leads first. FR-scoped runner solves both.
//
// Discard-on-invalid policy matches lib/enrichment's verifyBeforeStore:
//   status IN ('invalid','spamtrap','abuse','do_not_mail') -> purge email.
// 'catch-all' and 'unknown' are kept (can still bounce through, borderline).
//
// Usage: tsx scripts/verify-fr-active.ts
import fs from 'node:fs';
import path from 'node:path';

(function loadEnv() {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
})();

import { runBackup } from './backup-turso';
import { db } from '../lib/db';
import {
  isZeroBounceConfigured,
  shouldDiscardEmail,
  verifyEmail,
} from '../lib/emailVerify';

interface Candidate {
  id: number;
  channel_name: string;
  email: string;
  email_source: string | null;
  email_verified: string | null;
}

// Try to fetch remaining ZeroBounce credits — informational only, best-effort.
async function fetchZbCredits(): Promise<number | null> {
  const key = process.env.ZEROBOUNCE_API_KEY;
  if (!key) return null;
  try {
    const url = `https://api.zerobounce.net/v2/getcredits?api_key=${encodeURIComponent(key)}`;
    const r = await fetch(url);
    if (!r.ok) return null;
    const j = (await r.json()) as { Credits?: string };
    const n = Number(j.Credits ?? -1);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function main() {
  if (!isZeroBounceConfigured()) {
    console.error('ZEROBOUNCE_API_KEY missing — aborting.');
    process.exit(1);
  }

  // ---- Scope ----
  const scopeRes = await db.execute(
    `SELECT id, channel_name, email, email_source, email_verified
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND email IS NOT NULL AND email != ''
        AND (email_verified IS NULL OR email_verified IN ('unknown','catch-all'))
      ORDER BY id`,
  );
  const candidates: Candidate[] = scopeRes.rows.map((r) => ({
    id: Number(r.id),
    channel_name: String(r.channel_name),
    email: String(r.email),
    email_source: r.email_source === null ? null : String(r.email_source),
    email_verified:
      r.email_verified === null ? null : String(r.email_verified),
  }));

  console.log(`Scope: ${candidates.length} FR-active emails to (re)verify`);
  console.log('');
  for (const c of candidates.slice(0, 5)) {
    console.log(
      `  #${String(c.id).padEnd(5)} ${c.channel_name.padEnd(34)} ${c.email.padEnd(40)} prev_status=${c.email_verified ?? '(null)'}`,
    );
  }
  if (candidates.length > 5) console.log(`  ... (+${candidates.length - 5} more)`);
  console.log('');
  if (candidates.length === 0) {
    console.log('Nothing to verify — exiting.');
    return;
  }

  // ---- Credits pre ----
  const creditsPre = await fetchZbCredits();
  if (creditsPre !== null) {
    console.log(`ZeroBounce credits remaining (pre-run): ${creditsPre}`);
  }

  // ---- Backup ----
  console.log('Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);
  console.log('');

  // ---- Verify loop ----
  const stats = {
    processed: 0,
    valid: 0,
    invalid: 0,
    catchAll: 0,
    unknown: 0,
    spamtrap: 0,
    abuse: 0,
    doNotMail: 0,
    purged: 0,
    keptWithFlag: 0,
    details: [] as Array<{
      id: number;
      channel_name: string;
      email: string;
      status: string;
      subStatus: string | null;
      purged: boolean;
    }>,
  };

  const now = () => new Date().toISOString();
  console.log('=== Verify loop (500ms between calls to stay polite) ===');
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const tag = `[${i + 1}/${candidates.length}] #${c.id} ${c.channel_name.padEnd(32).slice(0, 32)}`;
    stats.processed++;
    try {
      const v = await verifyEmail(c.email);
      const status = v.status;
      const sub = v.subStatus;
      switch (status) {
        case 'valid':
          stats.valid++;
          break;
        case 'invalid':
          stats.invalid++;
          break;
        case 'catch-all':
          stats.catchAll++;
          break;
        case 'unknown':
          stats.unknown++;
          break;
        case 'spamtrap':
          stats.spamtrap++;
          break;
        case 'abuse':
          stats.abuse++;
          break;
        case 'do_not_mail':
          stats.doNotMail++;
          break;
      }
      let purged = false;
      if (shouldDiscardEmail(status)) {
        purged = true;
        stats.purged++;
        await db.execute({
          sql: `UPDATE leads
                   SET email = NULL,
                       email_source = NULL,
                       email_verified = NULL,
                       email_verified_at = NULL,
                       notes = CASE
                                 WHEN notes IS NULL OR notes = ''
                                   THEN 'Email purged by ZeroBounce: ' || ?
                                 ELSE notes || ' | Email purged by ZeroBounce: ' || ?
                               END,
                       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                 WHERE id = ?`,
          args: [status, status, c.id],
        });
      } else {
        stats.keptWithFlag++;
        await db.execute({
          sql: `UPDATE leads
                   SET email_verified = ?,
                       email_verified_at = ?,
                       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                 WHERE id = ?`,
          args: [status, now(), c.id],
        });
      }
      stats.details.push({
        id: c.id,
        channel_name: c.channel_name,
        email: c.email,
        status,
        subStatus: sub,
        purged,
      });
      const suffix = purged ? '  [PURGED]' : '';
      console.log(
        `${tag}  ${c.email.padEnd(42)} -> ${status}${sub ? ` (${sub})` : ''}${suffix}`,
      );
    } catch (err) {
      console.log(`${tag}  ERROR ${(err as Error).message}`);
    }
    if (i < candidates.length - 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  // ---- Credits post ----
  const creditsPost = await fetchZbCredits();

  console.log('');
  console.log('=== Summary ===');
  console.log(`  processed   : ${stats.processed}`);
  console.log(`  valid       : ${stats.valid}`);
  console.log(`  catch-all   : ${stats.catchAll}`);
  console.log(`  unknown     : ${stats.unknown}`);
  console.log(`  invalid     : ${stats.invalid}`);
  console.log(`  spamtrap    : ${stats.spamtrap}`);
  console.log(`  abuse       : ${stats.abuse}`);
  console.log(`  do_not_mail : ${stats.doNotMail}`);
  console.log(`  purged      : ${stats.purged}`);
  console.log(`  kept w/flag : ${stats.keptWithFlag}`);
  if (creditsPre !== null && creditsPost !== null) {
    console.log(
      `  ZeroBounce credits pre=${creditsPre}  post=${creditsPost}  used=${creditsPre - creditsPost}`,
    );
  }
  console.log(`  est. cost   : ~$${(stats.processed * 0.004).toFixed(3)} (at $0.004/verify)`);

  // ---- Purged details ----
  const purgedList = stats.details.filter((d) => d.purged);
  if (purgedList.length > 0) {
    console.log('');
    console.log('Purged emails:');
    for (const d of purgedList) {
      console.log(
        `  #${String(d.id).padEnd(5)} ${d.channel_name.padEnd(34)} ${d.email}  reason=${d.status}${d.subStatus ? ` (${d.subStatus})` : ''}`,
      );
    }
  }

  // ---- Final FR-active verification distribution ----
  console.log('');
  console.log('=== Post-verify FR-active email_verified distribution ===');
  const dist = await db.execute(
    `SELECT COALESCE(email_verified,'(null)') as v, COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND email IS NOT NULL AND email != ''
      GROUP BY v ORDER BY c DESC`,
  );
  for (const r of dist.rows) {
    console.log(`  ${String(r.v).padEnd(14)} ${r.c}`);
  }

  const usable = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND email IS NOT NULL
        AND email_verified IN ('valid','catch-all')`,
  );
  console.log('');
  console.log(`FR-active emails marked usable (valid + catch-all): ${usable.rows[0].c}`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Verify FAILED: ${(err as Error).message}`);
  process.exit(1);
});
