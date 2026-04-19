// Enrich ONLY FR-active leads in two phases:
//   Phase 1 — enrichLeadFull with skipInstagramBio=true on every lead.
//             Does the About-page fetch + the Website fetch (if a URL was
//             discovered on the About page). Keeps ig_bio_fetched=0 so the
//             Apify phase can pick them up.
//   Phase 2 — enrichBatchViaApify on refreshed leads (only those that still
//             have no email + have an IG handle + ig_bio_fetched=0).
//
// FR-scoped so we don't burn Apify credits on US/ROW leads (the stock CLI
// path is global and orders by subs DESC, which would pull anglophone leads
// first). See scripts/diagnostics/enrich-scope.ts for the scope count.
//
// Usage:
//   tsx scripts/enrich-fr-active.ts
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

import { db, getLeadById, updateLeadContacts, type Lead } from '../lib/db';
import { enrichLeadFull, enrichBatchViaApify } from '../lib/enrichment';
import { isApifyConfigured } from '../lib/apify';

async function getFrActifsNeedingEnrich(): Promise<Lead[]> {
  // Matches getUnenrichedLeads' WHERE clause but scoped to FR actifs.
  const res = await db.execute(
    `SELECT * FROM leads
      WHERE target_market = 'fr'
        AND (outreach_status IS NULL
             OR outreach_status NOT IN ('dead','inactive','converted'))
        AND (email IS NULL OR email = '')
        AND (
          about_page_fetched = 0
          OR (instagram_handle IS NOT NULL AND instagram_handle != '' AND ig_bio_fetched = 0)
          OR (website_url IS NOT NULL AND website_url != '' AND website_fetched = 0)
        )
      ORDER BY subscribers DESC`,
  );
  const ids = res.rows.map((r) => Number(r.id));
  const leads: Lead[] = [];
  for (const id of ids) {
    const l = await getLeadById(id);
    if (l) leads.push(l);
  }
  return leads;
}

function short(s: string | null | undefined, max = 28): string {
  if (!s) return '—';
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

async function main() {
  if (!isApifyConfigured()) {
    console.error('APIFY_API_TOKEN missing — aborting.');
    process.exit(1);
  }

  const leads = await getFrActifsNeedingEnrich();
  console.log(`Scope: ${leads.length} FR-actifs to enrich (no email yet, some level pending)`);
  console.log('');

  // ---- Phase 1 ----
  console.log('=== Phase 1: about-page + website cascade (IG deferred to Apify) ===');
  console.log('');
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
    const tag = `[${i + 1}/${leads.length}] #${lead.id} ${short(lead.channel_name, 32)}`;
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
      const emailInfo = r.email
        ? ` email=${r.email} (${r.emailSource})`
        : '';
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
    // Gentle pacing — YouTube about-pages handle 1-2 req/s fine. 1.5s keeps us well under.
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  console.log('');
  console.log(`Phase 1 done:`);
  console.log(`  about_page fetched : ${stats.aboutFetched}`);
  console.log(`  about_page emails  : ${stats.aboutEmails}`);
  console.log(`  new IG discovered  : ${stats.aboutIgDiscovered}`);
  console.log(`  website fetched    : ${stats.websiteFetched}`);
  console.log(`  website emails     : ${stats.websiteEmails}`);
  console.log(`  errors             : ${stats.errors}`);

  // ---- Phase 2: Apify IG ----
  console.log('');
  console.log('=== Phase 2: Apify Instagram Profile Scraper ===');
  // Refresh each lead from DB so we have the post-Phase-1 state
  // (especially new instagram_handle discovered from About pages).
  const refreshed: Lead[] = [];
  for (const l of leads) {
    const fresh = await getLeadById(l.id);
    if (fresh) refreshed.push(fresh);
  }
  const eligibleForApify = refreshed.filter(
    (l) => !!l.instagram_handle && !l.email && !l.ig_bio_fetched,
  );
  console.log(`  eligible for Apify: ${eligibleForApify.length}`);
  if (eligibleForApify.length === 0) {
    console.log('  (nothing to do — skipping Apify call)');
  } else {
    console.log(`  calling Apify Instagram Profile Scraper (1 run, batched)...`);
    const apifyResult = await enrichBatchViaApify(eligibleForApify);
    console.log(`  Apify processed    : ${apifyResult.processed}`);
    console.log(`  Apify emails found : ${apifyResult.emailsFound}`);
    console.log(`  Apify websites     : ${apifyResult.websitesFound}`);
    console.log(`  Apify errors       : ${apifyResult.errors}`);
  }

  // ---- Final coverage ----
  console.log('');
  console.log('=== Final FR-active coverage ===');
  const cov = await db.execute(
    `SELECT
       COUNT(*) as total_fr_actifs,
       SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) as with_email,
       SUM(CASE WHEN instagram_handle IS NOT NULL AND instagram_handle != '' THEN 1 ELSE 0 END) as with_ig,
       SUM(CASE WHEN linkedin_url IS NOT NULL AND linkedin_url != '' THEN 1 ELSE 0 END) as with_linkedin,
       SUM(CASE WHEN website_url IS NOT NULL AND website_url != '' THEN 1 ELSE 0 END) as with_website,
       SUM(CASE WHEN enriched_at IS NOT NULL THEN 1 ELSE 0 END) as enriched
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))`,
  );
  const row = cov.rows[0];
  console.log(`  total_fr_actifs : ${row.total_fr_actifs}`);
  console.log(`  with_email      : ${row.with_email}`);
  console.log(`  with_ig         : ${row.with_ig}`);
  console.log(`  with_linkedin   : ${row.with_linkedin}`);
  console.log(`  with_website    : ${row.with_website}`);
  console.log(`  enriched        : ${row.enriched}`);
}

main().catch((err) => {
  console.error(`Enrich FAILED: ${(err as Error).message}`);
  process.exit(1);
});
