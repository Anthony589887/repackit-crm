// Read-only audit for the /funnel dashboard planning.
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

  console.log('=== outreach_status counts (all leads, all markets) ===');
  const byStatus = await db.execute(
    `SELECT COALESCE(outreach_status, '(null)') as s, COUNT(*) as c
       FROM leads GROUP BY s ORDER BY c DESC`,
  );
  for (const r of byStatus.rows) {
    console.log(`  ${String(r.s).padEnd(14)} ${r.c}`);
  }

  console.log('\n=== outreach_events.event_type counts ===');
  const byEvent = await db.execute(
    `SELECT event_type, COUNT(*) as c FROM outreach_events
      GROUP BY event_type ORDER BY c DESC`,
  );
  if (byEvent.rows.length === 0) console.log('  (no outreach_events yet)');
  for (const r of byEvent.rows) {
    console.log(`  ${String(r.event_type).padEnd(22)} ${r.c}`);
  }
  const totalEvents = await db.execute(
    `SELECT COUNT(*) as c FROM outreach_events`,
  );
  console.log(`  ----`);
  console.log(`  total events: ${totalEvents.rows[0]?.c}`);

  console.log('\n=== last_contacted_at vs last_response_at coverage ===');
  const timestamps = await db.execute(
    `SELECT
       SUM(CASE WHEN last_contacted_at IS NOT NULL THEN 1 ELSE 0 END) as contacted,
       SUM(CASE WHEN last_response_at IS NOT NULL THEN 1 ELSE 0 END) as responded
       FROM leads`,
  );
  console.log(`  last_contacted_at NOT NULL : ${timestamps.rows[0]?.contacted}`);
  console.log(`  last_response_at  NOT NULL : ${timestamps.rows[0]?.responded}`);

  console.log('\n=== FR-scoped funnel preview (our real target) ===');
  const fr = await db.execute(
    `SELECT
       COUNT(*) as total_active,
       SUM(CASE WHEN last_contacted_at IS NOT NULL THEN 1 ELSE 0 END) as sent,
       SUM(CASE WHEN outreach_status IN ('responded','call_booked','converted','rejected','not_now','follow_up') THEN 1 ELSE 0 END) as replied_all,
       SUM(CASE WHEN outreach_status IN ('responded','call_booked','converted') THEN 1 ELSE 0 END) as positive,
       SUM(CASE WHEN outreach_status IN ('call_booked','converted') THEN 1 ELSE 0 END) as call_booked,
       SUM(CASE WHEN outreach_status = 'converted' THEN 1 ELSE 0 END) as converted
       FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive'))`,
  );
  const f = fr.rows[0];
  console.log(`  total FR ICP1 (active+converted) : ${f?.total_active}`);
  console.log(`  Sent      : ${f?.sent}`);
  console.log(`  Replied   : ${f?.replied_all}`);
  console.log(`  Positive* : ${f?.positive}  (*= responded + call_booked + converted)`);
  console.log(`  Call bk   : ${f?.call_booked}`);
  console.log(`  Converted : ${f?.converted}`);
}

void main();
