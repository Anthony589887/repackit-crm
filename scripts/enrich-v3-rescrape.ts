// Enrich the 65 V3 re-scrape leads (target_market='fr' AND
// sub_niche='v3-rescrape' AND enriched_at IS NULL).
//
// Reuses the same 2-phase pattern as scripts/enrich-fr-active.ts:
//   Phase 1 — enrichLeadFull(lead, { skipInstagramBio: true })
//             does About-page + Website cascade. Keeps ig_bio_fetched=0 so
//             Phase 2 can pick them up.
//   Phase 2 — enrichBatchViaApify on refreshed leads (IG handle + no email
//             + ig_bio_fetched=0).
//
// Then applies the 3 preventive cleanup UPDATEs inline:
//   - Junk emails (tally.so, .png, @domaine.com, @example, ...)
//   - Truncated IG handles (<4 chars or https/http/www)
//   - schema.org placeholder websites
//
// Backup first. Final SQL reports printed at the end.
//
// Usage: tsx scripts/enrich-v3-rescrape.ts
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
import { db, getLeadById, updateLeadContacts, type Lead } from '../lib/db';
import { enrichLeadFull, enrichBatchViaApify } from '../lib/enrichment';
import { isApifyConfigured } from '../lib/apify';

async function getV3Candidates(): Promise<Lead[]> {
  const res = await db.execute(
    `SELECT id FROM leads
      WHERE target_market='fr'
        AND sub_niche='v3-rescrape'
        AND enriched_at IS NULL
      ORDER BY subscribers DESC`,
  );
  const ids = res.rows.map((r) => Number(r.id));
  const out: Lead[] = [];
  for (const id of ids) {
    const l = await getLeadById(id);
    if (l) out.push(l);
  }
  return out;
}

function short(s: string | null | undefined, max = 28): string {
  if (!s) return '—';
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

const notesConcatSql = (tag: string) =>
  `CASE WHEN notes IS NULL OR notes = '' THEN '${tag.replace(/'/g, "''")}' ELSE notes || ' | ${tag.replace(/'/g, "''")}' END`;

async function main() {
  if (!isApifyConfigured()) {
    console.error('APIFY_API_TOKEN missing — aborting.');
    process.exit(1);
  }

  const leads = await getV3Candidates();
  console.log(`Scope: ${leads.length} V3-rescrape FR leads to enrich (enriched_at IS NULL)`);
  console.log('');
  if (leads.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  console.log('Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);
  console.log('');

  // =========================================================
  // Phase 1 — About + Website cascade (IG deferred to Apify)
  // =========================================================
  console.log('=== Phase 1: about-page + website cascade (IG deferred) ===');
  const stats = {
    aboutFetched: 0,
    aboutEmails: 0,
    aboutIgDiscovered: 0,
    websiteFetched: 0,
    websiteEmails: 0,
    errors: 0,
  };
  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const tag = `[${String(i + 1).padStart(2)}/${leads.length}] #${lead.id} ${short(lead.channel_name, 30)}`;
    try {
      const r = await enrichLeadFull(lead, { skipInstagramBio: true });
      await updateLeadContacts(lead.id, {
        email: r.email ?? null,
        email_source: r.emailSource ?? null,
        email_verified: r.emailVerified ?? null,
        email_verified_at: r.emailVerifiedAt ?? null,
        instagram_handle: r.instagramHandle ?? null,
        instagram_url: r.instagramUrl ?? null,
        instagram_source: r.instagramSource ?? null,
        linkedin_url: r.linkedinUrl ?? null,
        website_url: r.websiteUrl ?? null,
        all_links: r.allLinks.length ? JSON.stringify(r.allLinks) : null,
        about_page_fetched: r.aboutPageFetched,
        ig_bio_fetched: r.igBioFetched,
        website_fetched: r.websiteFetched,
        enriched_at: new Date().toISOString(),
      });

      if (r.levelsAttempted.includes('about_page')) stats.aboutFetched++;
      if (r.emailFoundAt === 'about_page') stats.aboutEmails++;
      if (r.newInstagram) stats.aboutIgDiscovered++;
      if (r.levelsAttempted.includes('website')) stats.websiteFetched++;
      if (r.emailFoundAt === 'website') stats.websiteEmails++;

      const aboutMark = r.levelsAttempted.includes('about_page')
        ? r.levelsSucceeded.includes('about_page')
          ? 'ok'
          : 'fail'
        : 'skip';
      const webMark = r.levelsAttempted.includes('website')
        ? r.emailFoundAt === 'website'
          ? 'email'
          : r.levelsSucceeded.includes('website')
            ? 'no-email'
            : 'fail'
        : 'skip';
      const emailInfo = r.email ? ` email=${r.email} (${r.emailSource})` : '';
      const igInfo = r.instagramHandle
        ? ` ig=@${r.instagramHandle}${r.newInstagram ? ' (new)' : ''}`
        : '';
      const webInfo = r.websiteUrl ? ` web=${short(r.websiteUrl, 40)}` : '';
      console.log(
        `${tag}  about=${aboutMark}  web=${webMark}${emailInfo}${igInfo}${webInfo}`,
      );
    } catch (err) {
      stats.errors++;
      console.log(`${tag}  ERROR ${(err as Error).message}`);
    }
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  console.log('');
  console.log('Phase 1 done:');
  console.log(`  about_page fetched : ${stats.aboutFetched}`);
  console.log(`  about_page emails  : ${stats.aboutEmails}`);
  console.log(`  new IG discovered  : ${stats.aboutIgDiscovered}`);
  console.log(`  website fetched    : ${stats.websiteFetched}`);
  console.log(`  website emails     : ${stats.websiteEmails}`);
  console.log(`  errors             : ${stats.errors}`);

  // =========================================================
  // Phase 2 — Apify IG batch
  // =========================================================
  console.log('');
  console.log('=== Phase 2: Apify Instagram Profile Scraper ===');
  const refreshed: Lead[] = [];
  for (const l of leads) {
    const fresh = await getLeadById(l.id);
    if (fresh) refreshed.push(fresh);
  }
  const eligible = refreshed.filter(
    (l) => !!l.instagram_handle && !l.email && !l.ig_bio_fetched,
  );
  console.log(`  eligible for Apify : ${eligible.length}`);
  if (eligible.length === 0) {
    console.log('  (nothing to do — skipping Apify call)');
  } else {
    console.log(`  calling Apify Instagram Profile Scraper (1 run, batched)...`);
    const apifyResult = await enrichBatchViaApify(eligible);
    console.log(`  Apify processed    : ${apifyResult.processed}`);
    console.log(`  Apify emails found : ${apifyResult.emailsFound}`);
    console.log(`  Apify websites     : ${apifyResult.websitesFound}`);
    console.log(`  Apify errors       : ${apifyResult.errors}`);
  }

  // =========================================================
  // Phase 3 — Preventive cleanup (3 UPDATEs)
  // =========================================================
  console.log('');
  console.log('=== Phase 3: preventive cleanup on v3-rescrape ===');

  const junkEmailTag =
    'Email purged: junk pattern (placeholder/template/filename)';
  const junkIgTag = 'IG handle purged: fragment/truncated';
  const junkWebTag = 'Website purged: schema.org placeholder';

  const emailRes = await db.execute(
    `UPDATE leads
        SET email = NULL,
            email_source = NULL,
            email_verified = NULL,
            email_verified_at = NULL,
            notes = ${notesConcatSql(junkEmailTag)},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr' AND sub_niche='v3-rescrape'
        AND (
          email LIKE '%@tally.so'
          OR email LIKE '%@domaine.com'
          OR email LIKE '%@example.%'
          OR email LIKE '%@email.com'
          OR email LIKE '%.png'
          OR email LIKE '%.jpg'
          OR email LIKE '%.gif'
          OR email LIKE '%@2x.%'
          OR email LIKE '%placeholder%'
          OR email LIKE '%@yourdomain%'
          OR email LIKE '%@yoursite%'
        )`,
  );
  console.log(`  junk emails purged : ${Number(emailRes.rowsAffected ?? 0)}`);

  const igRes = await db.execute(
    `UPDATE leads
        SET instagram_handle = NULL,
            instagram_url = NULL,
            instagram_source = NULL,
            notes = ${notesConcatSql(junkIgTag)},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr' AND sub_niche='v3-rescrape'
        AND instagram_handle IS NOT NULL
        AND (
          LENGTH(instagram_handle) < 4
          OR instagram_handle IN ('https','http','www')
        )`,
  );
  console.log(`  truncated IG purged : ${Number(igRes.rowsAffected ?? 0)}`);

  const webRes = await db.execute(
    `UPDATE leads
        SET website_url = NULL,
            notes = ${notesConcatSql(junkWebTag)},
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE target_market='fr' AND sub_niche='v3-rescrape'
        AND website_url IS NOT NULL
        AND website_url LIKE '%schema.org%'`,
  );
  console.log(`  schema.org websites purged : ${Number(webRes.rowsAffected ?? 0)}`);

  // =========================================================
  // Final reports
  // =========================================================
  console.log('');
  console.log('=== Coverage of the 65 v3-rescrape leads (post-cleanup) ===');
  const cov = await db.execute(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) as with_email,
       SUM(CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 1 ELSE 0 END) as with_ig,
       SUM(CASE WHEN website_url IS NOT NULL AND website_url != '' THEN 1 ELSE 0 END) as with_website,
       SUM(CASE WHEN linkedin_url IS NOT NULL AND linkedin_url != '' THEN 1 ELSE 0 END) as with_linkedin,
       SUM(CASE WHEN enriched_at IS NOT NULL THEN 1 ELSE 0 END) as enriched
       FROM leads
      WHERE target_market='fr' AND sub_niche='v3-rescrape'`,
  );
  const c = cov.rows[0];
  const total = Number(c.total);
  const pct = (n: number) => `${((n / total) * 100).toFixed(0)}%`;
  console.log(`  total          : ${c.total}`);
  console.log(`  with_email     : ${c.with_email}  (${pct(Number(c.with_email))})`);
  console.log(`  with_ig        : ${c.with_ig}  (${pct(Number(c.with_ig))})`);
  console.log(`  with_website   : ${c.with_website}  (${pct(Number(c.with_website))})`);
  console.log(`  with_linkedin  : ${c.with_linkedin}  (${pct(Number(c.with_linkedin))})`);
  console.log(`  enriched       : ${c.enriched}`);

  console.log('');
  console.log('=== Pool IG total FR ICP1 actifs (post-enrich v3) ===');
  const pool = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr'
        AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND instagram_handle IS NOT NULL`,
  );
  console.log(`  FR ICP1 actifs with_ig : ${pool.rows[0]?.c}`);

  console.log('');
  console.log('=== Niche × IG coverage (FR ICP1 actifs) ===');
  const byNiche = await db.execute(
    `SELECT niche,
            COUNT(*) as total,
            SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as with_ig,
            ROUND(100.0 * SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 0) as pct
       FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche
      ORDER BY with_ig DESC`,
  );
  console.log(
    `  ${'niche'.padEnd(18)} ${'total'.padStart(6)} ${'with_ig'.padStart(8)} ${'pct'.padStart(5)}`,
  );
  for (const r of byNiche.rows) {
    console.log(
      `  ${String(r.niche).padEnd(18)} ${String(r.total).padStart(6)} ${String(r.with_ig).padStart(8)} ${String(r.pct).padStart(4)}%`,
    );
  }

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`FAILED: ${(err as Error).message}`);
  process.exit(1);
});
