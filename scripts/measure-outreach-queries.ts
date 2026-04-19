// One-off instrumentation to measure SQL query count before/after FIX 4.
// Patches the underlying libsql client (not the Proxy!) to count execute()
// calls, then runs both the old and the new Outreach dashboard path.
//
// Usage: tsx scripts/measure-outreach-queries.ts
import fs from 'node:fs';
import path from 'node:path';
import type { Client } from '@libsql/client';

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
loadEnv();

import {
  db,
  getLeadsToContact,
  getFollowUps,
  getOutreachStats,
  getOutreachDashboardSegmented,
} from '../lib/db';

let queryCount = 0;

async function warmUp() {
  // Force initDb to run (it's idempotent — cached on globalThis).
  await getLeadsToContact();
  // Now the singleton exists on globalThis.__leadsDb. Patch its execute().
  const real = (globalThis as unknown as { __leadsDb: Client }).__leadsDb;
  const realExec = real.execute.bind(real);
  real.execute = ((...args: Parameters<typeof realExec>) => {
    queryCount++;
    return realExec(...args);
  }) as Client['execute'];
}

async function naiveMulti() {
  // Mirror the OLD path: 4 sequential getOutreachDashboard() calls.
  for (const market of [undefined, 'fr', 'us', 'row'] as const) {
    await Promise.all([
      getLeadsToContact(undefined, market),
      getFollowUps(undefined, market),
      getOutreachStats(market),
    ]);
  }
}

async function main() {
  await warmUp();

  queryCount = 0;
  await naiveMulti();
  const before = queryCount;

  queryCount = 0;
  await getOutreachDashboardSegmented();
  const after = queryCount;

  console.log(`BEFORE (naive 4x getOutreachDashboard): ${before} queries`);
  console.log(`AFTER  (getOutreachDashboardSegmented): ${after} queries`);
  const reduction = before === 0 ? 0 : ((before - after) / before) * 100;
  console.log(
    `Saving: ${before - after} queries (${reduction.toFixed(1)}% reduction)`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
