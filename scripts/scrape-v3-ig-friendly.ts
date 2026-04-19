// V3 re-scrape targeting IG-friendly FR niches with a fresh set of
// 35 queries (7 niches × 5 queries). Hardcoded in this file so we don't
// pollute lib/categories.ts with a transient query set.
//
// Pipeline per query (mirrors runCategoryCli but inline + FR-specific):
//   1. searchChannels(query, 20, 'fr')
//   2. For each channel_id: DB dedup early (skip existing -> saves quota
//      on the per-channel activity fetch).
//   3. getChannelDetails on remaining NEW channels.
//   4. For each in sub range [2000, 30000]:
//        channelToLead(..., apiKey) -> triggers activity fetch (2 units)
//        isInactive(last_video) -> skip if >= 90 days
//        upsertLead with overrides (target_market='fr', language='fr',
//        sub_niche='v3-rescrape' for traceability).
//
// Quota safety: on YouTube 403, STOP immediately (don't burn more), then
// still run the final SQL reports on whatever landed in DB.
//
// Usage: tsx scripts/scrape-v3-ig-friendly.ts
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

import { db, upsertLead } from '../lib/db';
import {
  channelToLead,
  getChannelDetails,
  searchChannels,
  YouTubeApiError,
} from '../lib/youtube';
import { isInactive, daysSinceLastVideo } from '../lib/activity';
import type { InValue } from '@libsql/client';

// ---- V3 FR query set ----
interface MiniCategory {
  niche: string;
  queries: string[];
}

const V3_CATS: MiniCategory[] = [
  {
    niche: 'immobilier',
    queries: [
      'combien je gagne avec mes appartements',
      "j'ai acheté mon premier immeuble",
      "vivre de l'immobilier sans travailler",
      'cashflow positif premier investissement',
      'mon parcours investisseur immobilier débutant',
    ],
  },
  {
    niche: 'coaching',
    queries: [
      'combien gagnent mes clients en coaching',
      "j'ai signé mes premiers clients coaching",
      'lancer son activité de coach',
      'mon premier mois en tant que coach',
      'vivre du coaching à temps plein',
    ],
  },
  {
    niche: 'ecommerce',
    queries: [
      'créer sa marque de niche en ligne',
      "j'ai vendu mon ecommerce",
      'mes premiers euros sur amazon',
      'développer une boutique shopify rentable',
      'un an après le lancement de mon shop',
    ],
  },
  {
    niche: 'finance',
    queries: [
      'mon métier de conseiller patrimonial',
      "j'accompagne mes clients investisseurs",
      'comment je forme aux placements',
      'mes clients en gestion privée',
      'lancer une activité de conseiller financier',
    ],
  },
  {
    niche: 'sante-bien-etre',
    queries: [
      'mon cabinet de naturopathie en ligne',
      'accompagner ses clients à distance santé',
      'mes formations en nutrition',
      'développer son activité de coach santé',
      'vivre de mon métier dans le bien-être',
    ],
  },
  {
    niche: 'marketing',
    queries: [
      'mes clients en marketing digital',
      'lancer son agence marketing',
      'mon premier client copywriting',
      "développer son activité de growth hacker",
      'vivre du marketing freelance',
    ],
  },
  {
    niche: 'consulting',
    queries: [
      'mes premiers clients en consulting',
      'lancer son activité de consultant indépendant',
      'mon premier contrat consulting',
      'vendre ses services aux entreprises',
      'vivre de son expertise B2B',
    ],
  },
];

const SUBS_MIN = 2000;
const SUBS_MAX = 30000;
const QUERY_SLEEP_MS = 2000;

function requireApiKey(): string {
  const k = process.env.YOUTUBE_API_KEY;
  if (!k || k === 'placeholder_change_me') {
    console.error('YOUTUBE_API_KEY missing or placeholder — aborting.');
    process.exit(1);
  }
  return k;
}

async function channelExists(channelId: string): Promise<boolean> {
  const r = await db.execute({
    sql: 'SELECT id FROM leads WHERE channel_id = ?',
    args: [channelId as InValue],
  });
  return r.rows.length > 0;
}

interface QueryStats {
  niche: string;
  query: string;
  videosReturned: number;
  inRange: number;
  skippedDedup: number;
  skippedInactive: number;
  newInserted: number;
  quotaEstimate: number;
  errored: boolean;
  errorMessage?: string;
}

async function runOneQuery(
  apiKey: string,
  niche: string,
  query: string,
): Promise<QueryStats> {
  const stats: QueryStats = {
    niche,
    query,
    videosReturned: 0,
    inRange: 0,
    skippedDedup: 0,
    skippedInactive: 0,
    newInserted: 0,
    quotaEstimate: 0,
    errored: false,
  };

  // 1. search.list — 100 units
  let ids: string[];
  try {
    ids = await searchChannels(apiKey, query, 20, 'fr');
    stats.quotaEstimate += 100;
  } catch (err) {
    stats.errored = true;
    stats.errorMessage = (err as Error).message;
    throw err;
  }
  stats.videosReturned = ids.length;
  if (ids.length === 0) return stats;

  // 2. Dedup EARLY against DB — saves activity-fetch quota on channels we
  //    already have. Check per-id (cheap local DB call).
  const newIds: string[] = [];
  for (const id of ids) {
    // eslint-disable-next-line no-await-in-loop
    if (await channelExists(id)) stats.skippedDedup++;
    else newIds.push(id);
  }
  if (newIds.length === 0) return stats;

  // 3. channels.list for NEW ids only. 1 unit per batch of ≤50 ids.
  let channels;
  try {
    channels = await getChannelDetails(apiKey, newIds);
    stats.quotaEstimate += Math.ceil(newIds.length / 50);
  } catch (err) {
    stats.errored = true;
    stats.errorMessage = (err as Error).message;
    throw err;
  }

  // 4. For each channel in sub range: activity fetch + insert.
  for (const ch of channels) {
    const subs = parseInt(ch.statistics.subscriberCount ?? '0', 10) || 0;
    if (subs < SUBS_MIN || subs > SUBS_MAX) continue;
    stats.inRange++;

    // channelToLead triggers fetchLastVideoDate (2 units)
    let lead;
    try {
      lead = await channelToLead(
        ch,
        niche,
        query,
        'icp1',
        {
          targetMarket: 'fr',
          language: 'fr',
          subNiche: 'v3-rescrape',
        },
        apiKey,
      );
      stats.quotaEstimate += 2;
    } catch (err) {
      stats.errored = true;
      stats.errorMessage = (err as Error).message;
      throw err;
    }

    if (isInactive(lead.last_video_published_at ?? null)) {
      const d = daysSinceLastVideo(lead.last_video_published_at ?? null);
      console.log(
        `   - skip inactive: ${ch.snippet.title} (last video ${d ?? '?'}d ago)`,
      );
      stats.skippedInactive++;
      continue;
    }

    try {
      await upsertLead(lead);
      stats.newInserted++;
    } catch (err) {
      console.log(
        `   - upsert fail: ${ch.snippet.title} — ${(err as Error).message}`,
      );
    }
  }

  return stats;
}

async function runSqlReports() {
  console.log('');
  console.log('=== 1. Total FR leads ===');
  const totalFr = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE target_market='fr'`,
  );
  console.log(`  total FR leads: ${totalFr.rows[0]?.c}`);

  console.log('\n=== 2. FR ICP1 actifs niche distribution ===');
  const byNiche = await db.execute(
    `SELECT niche, COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY c DESC`,
  );
  for (const r of byNiche.rows) {
    console.log(`  ${String(r.niche).padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 3. IG coverage by niche (FR ICP1 actifs) ===');
  const cov = await db.execute(
    `SELECT
       niche,
       COUNT(*) as total,
       SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as with_ig,
       ROUND(100.0 * SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 0) as pct_ig
       FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY pct_ig DESC`,
  );
  console.log(`  ${'niche'.padEnd(18)} ${'total'.padStart(6)} ${'with_ig'.padStart(8)} ${'pct'.padStart(5)}`);
  for (const r of cov.rows) {
    console.log(
      `  ${String(r.niche).padEnd(18)} ${String(r.total).padStart(6)} ${String(r.with_ig).padStart(8)} ${String(r.pct_ig).padStart(4)}%`,
    );
  }

  console.log('\n=== 4. Total IG handles FR ICP1 actifs (outreach pool) ===');
  const poolIg = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND instagram_handle IS NOT NULL`,
  );
  console.log(`  with_ig count: ${poolIg.rows[0]?.c}`);

  console.log('\n=== 5. New leads (v3-rescrape) by activity_status ===');
  const act = await db.execute(
    `SELECT
       CASE
         WHEN last_video_published_at IS NULL THEN 'unknown'
         WHEN julianday('now') - julianday(last_video_published_at) < 30 THEN 'active'
         WHEN julianday('now') - julianday(last_video_published_at) < 90 THEN 'semi_active'
         ELSE 'inactive'
       END as status,
       COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND sub_niche='v3-rescrape'
      GROUP BY status ORDER BY status`,
  );
  for (const r of act.rows) {
    console.log(`  ${String(r.status).padEnd(14)} ${r.c}`);
  }
}

async function sampleByNiche() {
  console.log('\n=== Sample qualitatif — 3 leads par niche (v3-rescrape only) ===');
  for (const cat of V3_CATS) {
    console.log(`\n  [${cat.niche}]`);
    const sample = await db.execute({
      sql: `SELECT id, channel_name, subscribers, source_query, instagram_handle
              FROM leads
             WHERE target_market='fr'
               AND sub_niche='v3-rescrape'
               AND niche = ?
             ORDER BY id DESC LIMIT 3`,
      args: [cat.niche],
    });
    if (sample.rows.length === 0) {
      console.log('    (no rows)');
      continue;
    }
    for (const r of sample.rows) {
      const subs = Number(r.subscribers);
      const subsLabel =
        subs >= 1000 ? `${(subs / 1000).toFixed(1)}K` : `${subs}`;
      const ig = r.instagram_handle === null ? 'N' : `Y(@${r.instagram_handle})`;
      console.log(
        `    #${String(r.id).padEnd(5)} ${String(r.channel_name).padEnd(38)} ${subsLabel.padStart(7)}  q="${String(r.source_query).slice(0, 40)}"  IG=${ig}`,
      );
    }
  }
}

async function main() {
  const apiKey = requireApiKey();

  console.log('V3 re-scrape — 7 niches × 5 queries = 35 total');
  console.log('');

  // Total FR before
  const before = await db.execute(
    `SELECT COUNT(*) as c FROM leads WHERE target_market='fr'`,
  );
  console.log(`FR leads before: ${before.rows[0]?.c}`);
  console.log('');

  const allStats: QueryStats[] = [];
  let totalQueries = 0;
  for (const cat of V3_CATS) totalQueries += cat.queries.length;
  let index = 0;
  let stopped = false;
  let stoppedAt: { niche: string; query: string; error: string } | null = null;
  let totalQuota = 0;

  outer: for (const cat of V3_CATS) {
    for (const query of cat.queries) {
      index++;
      const tag = `[${String(index).padStart(2)}/${totalQueries}] niche=${cat.niche.padEnd(16)} | q="${query}"`;
      try {
        const stats = await runOneQuery(apiKey, cat.niche, query);
        allStats.push(stats);
        totalQuota += stats.quotaEstimate;
        console.log(tag);
        console.log(
          `     Videos=${String(stats.videosReturned).padStart(3)}  InRange=${String(stats.inRange).padStart(2)}  Dedup=${String(stats.skippedDedup).padStart(2)}  Inactive=${String(stats.skippedInactive).padStart(2)}  NEW=${String(stats.newInserted).padStart(2)}  quota≈${stats.quotaEstimate}u`,
        );
      } catch (err) {
        if (err instanceof YouTubeApiError && err.code === 403) {
          console.error(`\n${tag}  YouTube 403 QUOTA EXCEEDED`);
          console.error(`  error: ${err.message}`);
          stopped = true;
          stoppedAt = { niche: cat.niche, query, error: err.message };
          break outer;
        }
        // Other error — log and continue
        console.error(`${tag}  ERROR: ${(err as Error).message}`);
      }
      // polite delay between queries
      if (index < totalQueries) {
        await new Promise((r) => setTimeout(r, QUERY_SLEEP_MS));
      }
    }
  }

  console.log('');
  console.log('=== Per-niche totals ===');
  const perNiche = new Map<
    string,
    { queriesRun: number; videos: number; inRange: number; newIns: number; inactive: number; dedup: number }
  >();
  for (const s of allStats) {
    const agg = perNiche.get(s.niche) ?? {
      queriesRun: 0,
      videos: 0,
      inRange: 0,
      newIns: 0,
      inactive: 0,
      dedup: 0,
    };
    agg.queriesRun++;
    agg.videos += s.videosReturned;
    agg.inRange += s.inRange;
    agg.newIns += s.newInserted;
    agg.inactive += s.skippedInactive;
    agg.dedup += s.skippedDedup;
    perNiche.set(s.niche, agg);
  }
  for (const [n, a] of perNiche) {
    console.log(
      `  ${n.padEnd(18)} queries=${a.queriesRun}  videos=${a.videos}  in_range=${a.inRange}  dedup=${a.dedup}  inactive=${a.inactive}  NEW=${a.newIns}`,
    );
  }

  const totalNew = allStats.reduce((s, x) => s + x.newInserted, 0);
  console.log('');
  console.log('=== GLOBAL totals ===');
  console.log(`  queries executed : ${allStats.length} / ${totalQueries}`);
  console.log(`  videos returned  : ${allStats.reduce((s, x) => s + x.videosReturned, 0)}`);
  console.log(`  in range         : ${allStats.reduce((s, x) => s + x.inRange, 0)}`);
  console.log(`  dedup vs DB      : ${allStats.reduce((s, x) => s + x.skippedDedup, 0)}`);
  console.log(`  skipped inactive : ${allStats.reduce((s, x) => s + x.skippedInactive, 0)}`);
  console.log(`  NEW inserted     : ${totalNew}`);
  console.log(`  quota estimate   : ~${totalQuota} units`);
  if (stopped && stoppedAt) {
    console.log('');
    console.log(
      `!! STOPPED EARLY at niche=${stoppedAt.niche} query="${stoppedAt.query}" — YouTube 403`,
    );
    console.log(
      '   Reprendre demain matin (reset quota ≈ 9h00 Paris) avec les queries restantes.',
    );
  }

  // Run the final SQL reports regardless of stop state
  await runSqlReports();
  await sampleByNiche();
}

main().catch((err) => {
  console.error(`\nFATAL: ${(err as Error).message}`);
  process.exit(1);
});
