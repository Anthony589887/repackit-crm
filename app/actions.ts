"use server";

import {
  addOutreachEvent,
  bulkUpdateOutreachStatus as dbBulkUpdateOutreachStatus,
  deleteLeadById,
  getDistinctNiches,
  getFollowUps,
  getLeadById,
  getLeads,
  getLeadsToContact,
  getOutreachCountsToday,
  getOutreachEvents,
  getOutreachDashboardSegmented,
  getOutreachStats,
  getStats,
  getUnclassifiedLeads,
  getUnenrichedLeads,
  getUnverifiedEmails,
  updateEmailVerification,
  clearEmailAndMarkInvalid,
  migrateStatusToOutreachStatus,
  updateLeadContacts,
  updateLeadIcp as dbUpdateLeadIcp,
  updateLeadNotes,
  updateLeadStatus,
  updateOutreachStatus as dbUpdateOutreachStatus,
  findLeadByLinkedin,
  upsertLead,
  reclassifyUnassigned,
  db,
  type Lead,
  type NewOutreachEvent,
  type OutreachEvent,
  type OutreachStats,
  type OutreachStatus,
  type Stats,
} from "@/lib/db";
import { revalidatePath } from "next/cache";
import {
  channelToLead,
  getChannelDetails,
  searchChannels,
  YouTubeApiError,
} from "@/lib/youtube";

function revalidateAll() {
  revalidatePath("/");
  revalidatePath("/leads");
  revalidatePath("/outreach");
}
import { enrichLeadFull, enrichBatchViaApify } from "@/lib/enrichment";
import { isApifyConfigured } from "@/lib/apify";
import {
  classifyBatch,
  isClaudeConfigured,
  type ClassifyBatchStats,
} from "@/lib/classify";
import {
  isZeroBounceConfigured,
  shouldDiscardEmail,
  verifyEmail,
} from "@/lib/emailVerify";
import {
  categories as allCategories,
  getCategoriesByIcp,
  getCategoryById,
  type ScrapingCategory,
} from "@/lib/categories";
import { fillTemplate, getTemplatesFor, templates, type MessageTemplate } from "@/lib/templates";
import { isInactive } from "@/lib/activity";
import type { Icp } from "@/lib/icp";
import type { InValue } from "@libsql/client";

export interface ActionFilters {
  niche?: string;
  status?: string;
  outreachStatus?: OutreachStatus;
  hasEmail?: boolean;
  hasInstagram?: boolean;
  search?: string;
  icp?: Icp | "unclassified";
}

export async function getFilteredLeads(filters: ActionFilters): Promise<Lead[]> {
  const leads = await getLeads({
    niche: filters.niche,
    status: filters.status,
    outreachStatus: filters.outreachStatus,
    hasEmail: filters.hasEmail,
    hasInstagram: filters.hasInstagram,
    icp: filters.icp,
  });
  if (filters.search && filters.search.trim()) {
    const q = filters.search.toLowerCase();
    return leads.filter((l) => l.channel_name.toLowerCase().includes(q));
  }
  return leads;
}

export async function updateStatus(id: number, status: string): Promise<void> {
  await updateLeadStatus(id, status);
}

export async function updateNotes(id: number, notes: string): Promise<void> {
  await updateLeadNotes(id, notes);
}

export async function removeLead(id: number): Promise<void> {
  await deleteLeadById(id);
  revalidateAll();
}

export async function fetchStats(): Promise<Stats> {
  return await getStats();
}

export async function fetchNiches(): Promise<string[]> {
  return await getDistinctNiches();
}

export async function updateLeadIcp(
  id: number,
  icp: Icp | null,
): Promise<void> {
  await dbUpdateLeadIcp(id, icp);
}

export async function reclassifyAll(): Promise<{
  reclassified: number;
  stillNull: number;
}> {
  return await reclassifyUnassigned();
}

// --- Scrape from UI ---
export interface ScrapeUiResult {
  found: number;
  inRange: number;
  imported: number;
  skipped: number;
  skippedInactive?: number;
  withEmail: number;
  withInstagram: number;
  error?: string;
}

export async function scrapeFromUi(
  query: string,
  niche: string,
  icp: Icp | null | undefined,
  minSubs: number,
  maxSubs: number,
): Promise<ScrapeUiResult> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey || apiKey === "placeholder_change_me") {
    return {
      found: 0,
      inRange: 0,
      imported: 0,
      skipped: 0,
      withEmail: 0,
      withInstagram: 0,
      error: "YOUTUBE_API_KEY not configured",
    };
  }
  if (!query?.trim() || !niche?.trim()) {
    return {
      found: 0,
      inRange: 0,
      imported: 0,
      skipped: 0,
      withEmail: 0,
      withInstagram: 0,
      error: "Query and niche are required",
    };
  }

  const effectiveMax = maxSubs > 0 ? maxSubs : Number.POSITIVE_INFINITY;

  let ids: string[];
  try {
    // Lower maxResults to fit Vercel serverless timeout
    ids = await searchChannels(apiKey, query, 20);
  } catch (err) {
    if (err instanceof YouTubeApiError) {
      return {
        found: 0,
        inRange: 0,
        imported: 0,
        skipped: 0,
        withEmail: 0,
        withInstagram: 0,
        error: `YouTube API error ${err.code}: ${err.message}`,
      };
    }
    throw err;
  }

  const channels = await getChannelDetails(apiKey, ids);

  let inRange = 0;
  let imported = 0;
  let skipped = 0;
  let skippedInactive = 0;
  let withEmail = 0;
  let withInstagram = 0;

  async function exists(channelId: string): Promise<boolean> {
    const r = await db.execute({
      sql: "SELECT id FROM leads WHERE channel_id = ?",
      args: [channelId as InValue],
    });
    return r.rows.length > 0;
  }

  for (const ch of channels) {
    const subs = parseInt(ch.statistics.subscriberCount ?? "0", 10) || 0;
    if (subs < minSubs || subs > effectiveMax) continue;
    inRange++;
    const wasExisting = await exists(ch.id);
    const lead = await channelToLead(
      ch,
      niche,
      query,
      icp,
      undefined,
      apiKey,
    );
    // Respect the 90d activity filter even on custom searches.
    if (isInactive(lead.last_video_published_at ?? null)) {
      skippedInactive++;
      continue;
    }
    try {
      await upsertLead(lead);
      if (wasExisting) skipped++;
      else imported++;
      if (lead.email) withEmail++;
      if (lead.instagram_handle) withInstagram++;
    } catch {
      skipped++;
    }
  }

  revalidateAll();
  return {
    found: channels.length,
    inRange,
    imported,
    skipped,
    skippedInactive,
    withEmail,
    withInstagram,
  };
}

// --- Enrich from UI (small batches to fit Vercel timeout) ---
export interface EnrichUiResult {
  processed: number;
  emailsFound: number;
  emailsFromAbout: number;
  emailsFromIg: number;
  emailsFromWebsite: number;
  instagramsFound: number;
  linkedinsFound: number;
  websitesFound: number;
  igRateLimited: boolean;
  remaining: number;
}

export async function enrichFromUi(
  limit: number,
  useApify: boolean = false,
): Promise<EnrichUiResult & { mode: "apify" | "direct" }> {
  // Apify: up to 10 handles per UI call (batched in a single Apify run, fits within serverless timeout).
  // Direct cascade: keep the existing cap at 5 leads.
  const cap = useApify
    ? Math.min(Math.max(1, limit), 10)
    : Math.min(Math.max(1, limit), 5);

  if (useApify) {
    if (!isApifyConfigured()) {
      return {
        processed: 0,
        emailsFound: 0,
        emailsFromAbout: 0,
        emailsFromIg: 0,
        emailsFromWebsite: 0,
        instagramsFound: 0,
        linkedinsFound: 0,
        websitesFound: 0,
        igRateLimited: false,
        remaining: (await getUnenrichedLeads(1000)).length,
        mode: "apify",
      };
    }
    const candidates = await getUnenrichedLeads(cap);
    const r = await enrichBatchViaApify(candidates);
    const remaining = (await getUnenrichedLeads(1000)).length;
    revalidateAll();
    return {
      processed: r.processed,
      emailsFound: r.emailsFound,
      emailsFromAbout: 0,
      emailsFromIg: r.emailsFound,
      emailsFromWebsite: 0,
      instagramsFound: 0,
      linkedinsFound: 0,
      websitesFound: r.websitesFound,
      igRateLimited: false,
      remaining,
      mode: "apify",
    };
  }

  const leads = await getUnenrichedLeads(cap);

  let emailsFound = 0;
  let emailsFromAbout = 0;
  let emailsFromIg = 0;
  let emailsFromWebsite = 0;
  let instagramsFound = 0;
  let linkedinsFound = 0;
  let websitesFound = 0;
  let igRateLimited = false;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    try {
      const r = await enrichLeadFull(lead, { skipInstagramBio: igRateLimited });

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

      if (r.newEmail) {
        emailsFound++;
        if (r.emailFoundAt === "about_page") emailsFromAbout++;
        else if (r.emailFoundAt === "instagram_bio") emailsFromIg++;
        else if (r.emailFoundAt === "website") emailsFromWebsite++;
      }
      if (r.newInstagram) instagramsFound++;
      if (r.newLinkedin) linkedinsFound++;
      if (r.newWebsite) websitesFound++;
      if (r.igRateLimited) igRateLimited = true;
    } catch {
      // swallow — this lead failed but continue with others
    }
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, igRateLimited ? 2000 : 3000));
    }
  }

  const remaining = (await getUnenrichedLeads(1000)).length;

  revalidateAll();
  return {
    processed: leads.length,
    emailsFound,
    emailsFromAbout,
    emailsFromIg,
    emailsFromWebsite,
    instagramsFound,
    linkedinsFound,
    websitesFound,
    igRateLimited,
    remaining,
    mode: "direct",
  };
}

// ============================================================
// Outreach actions
// ============================================================

// Revalidation helper re-used in all mutations below.

export async function logOutreachEvent(
  leadId: number,
  event: NewOutreachEvent,
): Promise<OutreachEvent> {
  return await addOutreachEvent(leadId, event);
}

export async function getLeadTimeline(leadId: number): Promise<OutreachEvent[]> {
  return await getOutreachEvents(leadId);
}

// Re-exported from lib/db for the Outreach client component to consume.
export type { OutreachBundle, OutreachBundleByMarket as OutreachDashboardMulti } from "@/lib/db";

export async function getOutreachDashboard(
  market?: import("@/lib/markets").TargetMarket,
): Promise<import("@/lib/db").OutreachBundle> {
  const [toContact, followUpsDue, metrics] = await Promise.all([
    getLeadsToContact(undefined, market),
    getFollowUps(undefined, market),
    getOutreachStats(market),
  ]);
  return {
    toContact,
    followUpsDue,
    pipelineStats: metrics.pipeline,
    metrics,
  };
}

// Fast path used by /outreach: single roundtrip for leads + events, then
// slices the result per market in memory. See getOutreachDashboardSegmented
// in lib/db.ts.
export async function getOutreachDashboardMulti(): Promise<
  import("@/lib/db").OutreachBundleByMarket
> {
  return await getOutreachDashboardSegmented();
}

export async function getTemplates(
  icp: Icp | null,
  channel: "instagram" | "email",
  language: import("@/lib/markets").Language,
): Promise<MessageTemplate[]> {
  return getTemplatesFor(icp, channel, language);
}

export async function fillTemplateAction(
  templateId: string,
  leadId: number,
  channel: "instagram" | "email" | "linkedin" = "instagram",
): Promise<{ subject?: string; body: string } | null> {
  const template = templates.find((t) => t.id === templateId);
  if (!template) return null;
  const lead = await getLeadById(leadId);
  if (!lead) return null;
  return fillTemplate(template, lead, channel);
}

// ============================================================
// Integration status (for UI toggles)
// ============================================================

export async function isApifyConfiguredAction(): Promise<boolean> {
  return isApifyConfigured();
}

export async function isClaudeConfiguredAction(): Promise<boolean> {
  return isClaudeConfigured();
}

// ============================================================
// Classification (Claude API)
// ============================================================

export async function classifyFromUi(
  limit: number,
  force: boolean = false,
): Promise<{
  stats: ClassifyBatchStats;
  skipped: boolean;
  reason?: string;
}> {
  if (!isClaudeConfigured()) {
    return {
      stats: { processed: 0, classified: 0, byIcp: {}, errors: 0, details: [] },
      skipped: true,
      reason: "ANTHROPIC_API_KEY not configured",
    };
  }
  const cap = Math.min(Math.max(1, limit), 20);
  const leads = force
    ? await getLeads({})
    : await getUnclassifiedLeads(cap);
  const batch = force ? leads.slice(0, cap) : leads;
  const stats = await classifyBatch(batch);
  revalidateAll();
  return { stats, skipped: false };
}

export async function countUnclassified(): Promise<number> {
  const leads = await getUnclassifiedLeads(10_000);
  return leads.length;
}

export async function bulkUpdateOutreachStatus(
  leadIds: number[],
  status: OutreachStatus,
): Promise<void> {
  await dbBulkUpdateOutreachStatus(leadIds, status);
  revalidateAll();
}

export async function updateSingleOutreachStatus(
  leadId: number,
  status: OutreachStatus,
): Promise<void> {
  await dbUpdateOutreachStatus(leadId, status);
}

export async function runMigrateStatusToOutreachStatus(): Promise<{
  migrated: number;
}> {
  return await migrateStatusToOutreachStatus();
}

export async function fetchOutreachCountsToday() {
  return await getOutreachCountsToday();
}

// ============================================================
// Email verification (ZeroBounce)
// ============================================================

export async function isZeroBounceConfiguredAction(): Promise<boolean> {
  return isZeroBounceConfigured();
}

export interface VerifyEmailsResult {
  processed: number;
  valid: number;
  invalid: number;
  catchAll: number;
  unknown: number;
  details: Array<{
    channel_name: string;
    email: string;
    status: string;
    removed: boolean;
  }>;
  skipped?: boolean;
  reason?: string;
}

export async function verifyEmailsFromUi(
  limit: number,
): Promise<VerifyEmailsResult> {
  if (!isZeroBounceConfigured()) {
    return {
      processed: 0,
      valid: 0,
      invalid: 0,
      catchAll: 0,
      unknown: 0,
      details: [],
      skipped: true,
      reason: "ZEROBOUNCE_API_KEY not configured",
    };
  }
  const cap = Math.min(Math.max(1, limit), 100);
  const leads = await getUnverifiedEmails(cap);
  const now = () => new Date().toISOString();
  const result: VerifyEmailsResult = {
    processed: 0,
    valid: 0,
    invalid: 0,
    catchAll: 0,
    unknown: 0,
    details: [],
  };

  for (const lead of leads) {
    if (!lead.email) continue;
    result.processed++;
    try {
      const v = await verifyEmail(lead.email);
      if (shouldDiscardEmail(v.status)) {
        await clearEmailAndMarkInvalid(lead.id, now());
        result.invalid++;
        result.details.push({
          channel_name: lead.channel_name,
          email: lead.email,
          status: v.status,
          removed: true,
        });
      } else {
        await updateEmailVerification(lead.id, v.status, now());
        if (v.status === "valid") result.valid++;
        else if (v.status === "catch-all") result.catchAll++;
        else result.unknown++;
        result.details.push({
          channel_name: lead.channel_name,
          email: lead.email,
          status: v.status,
          removed: false,
        });
      }
      await new Promise((r) => setTimeout(r, 500));
    } catch (error) {
      console.error(
        `[ZeroBounce] Error verifying ${lead.email}:`,
        error,
      );
    }
  }
  revalidateAll();
  return result;
}

export async function countUnverifiedEmails(): Promise<number> {
  const leads = await getUnverifiedEmails(10_000);
  return leads.length;
}

// ============================================================
// Scraping taxonomy
// ============================================================

export async function getCategoriesAction(): Promise<ScrapingCategory[]> {
  return allCategories;
}

export interface ScrapeCategoryResult {
  categoryId: string;
  categoryName: string;
  queriesRun: number;
  found: number;
  inRange: number;
  newLeads: number;
  skipped: number;
  skippedInactive?: number;
  error?: string;
}

async function runCategoryScrape(
  category: ScrapingCategory,
): Promise<ScrapeCategoryResult> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey || apiKey === "placeholder_change_me") {
    return {
      categoryId: category.id,
      categoryName: category.name,
      queriesRun: 0,
      found: 0,
      inRange: 0,
      newLeads: 0,
      skipped: 0,
      error: "YOUTUBE_API_KEY not configured",
    };
  }

  let found = 0;
  let inRange = 0;
  let newLeads = 0;
  let skipped = 0;
  let skippedInactive = 0;
  let queriesRun = 0;

  async function exists(channelId: string): Promise<boolean> {
    const r = await db.execute({
      sql: "SELECT id FROM leads WHERE channel_id = ?",
      args: [channelId as InValue],
    });
    return r.rows.length > 0;
  }

  for (const query of category.queries) {
    try {
      // 20 results per query (fits serverless timeout vs 50). Pass the
      // category's language as relevanceLanguage so FR queries bias toward
      // French creators.
      const ids = await searchChannels(apiKey, query, 20, category.language);
      queriesRun++;
      const channels = await getChannelDetails(apiKey, ids);
      found += channels.length;
      for (const ch of channels) {
        const subs =
          parseInt(ch.statistics.subscriberCount ?? "0", 10) || 0;
        if (
          subs < category.subscribers_min ||
          subs > category.subscribers_max
        )
          continue;
        inRange++;
        const wasExisting = await exists(ch.id);
        // Force target_market + language from the category so a FR-targeted
        // run tags every lead as FR even when the channel's country is set
        // to US/null. Also fetches last_video_published_at (+2 quota/channel).
        const lead = await channelToLead(
          ch,
          category.niche,
          query,
          category.icp,
          {
            targetMarket: category.target_market,
            language: category.language,
            subNiche: category.sub_niche ?? null,
          },
          apiKey,
        );
        if (isInactive(lead.last_video_published_at ?? null)) {
          skippedInactive++;
          continue;
        }
        try {
          await upsertLead(lead);
          if (wasExisting) skipped++;
          else newLeads++;
        } catch {
          skipped++;
        }
      }
    } catch (err) {
      if (err instanceof YouTubeApiError) {
        return {
          categoryId: category.id,
          categoryName: category.name,
          queriesRun,
          found,
          inRange,
          newLeads,
          skipped,
          skippedInactive,
          error: `YouTube API ${err.code}: ${err.message}`,
        };
      }
      throw err;
    }
  }

  revalidateAll();
  return {
    categoryId: category.id,
    categoryName: category.name,
    queriesRun,
    found,
    inRange,
    newLeads,
    skipped,
    skippedInactive,
  };
}

export async function scrapeCategoryFromUi(
  categoryId: string,
): Promise<ScrapeCategoryResult> {
  const cat = getCategoryById(categoryId);
  if (!cat) {
    return {
      categoryId,
      categoryName: categoryId,
      queriesRun: 0,
      found: 0,
      inRange: 0,
      newLeads: 0,
      skipped: 0,
      error: "Unknown category",
    };
  }
  return await runCategoryScrape(cat);
}

export interface ScrapeIcpStepResult {
  icp: "icp1" | "icp2" | "icp3";
  doneCategory: ScrapeCategoryResult | null;
  remainingCategoryIds: string[];
  totalCategories: number;
  position: number;
}

/**
 * Runs ONE category at a time so each call fits within serverless timeout.
 * The UI should call this in a loop, passing the `remainingCategoryIds`
 * from the previous response as the `startFromIds` argument.
 */
export async function scrapeIcpFromUi(
  icp: "icp1" | "icp2" | "icp3",
  startFromIds?: string[],
): Promise<ScrapeIcpStepResult> {
  const all = getCategoriesByIcp(icp);
  const queue =
    startFromIds && startFromIds.length > 0
      ? all.filter((c) => startFromIds.includes(c.id))
      : all;

  if (queue.length === 0) {
    return {
      icp,
      doneCategory: null,
      remainingCategoryIds: [],
      totalCategories: all.length,
      position: all.length,
    };
  }

  const next = queue[0];
  const done = await runCategoryScrape(next);
  const remaining = queue.slice(1).map((c) => c.id);
  return {
    icp,
    doneCategory: done,
    remainingCategoryIds: remaining,
    totalCategories: all.length,
    position: all.length - remaining.length,
  };
}

// ============================================================
// Funnel dashboard server action
// ============================================================

import {
  getFunnelOverview,
  getFunnelByChannel,
  getFunnelByNiche,
  getFunnelByTemplate,
  type FunnelMarket,
  type FunnelBreakdownRow,
} from "@/lib/db";
import { periodToIsoSince, type FunnelPeriod, type FunnelStageCounts } from "@/lib/funnel";

export interface FunnelDataBundle {
  overview: FunnelStageCounts;
  byNiche: FunnelBreakdownRow[];
  byTemplate: FunnelBreakdownRow[];
  byChannel: FunnelBreakdownRow[];
  scopeLabel: string; // "FR · 30d"
}

export async function getFunnelData(
  market: FunnelMarket,
  period: FunnelPeriod,
): Promise<FunnelDataBundle> {
  const sinceIso = periodToIsoSince(period);
  const filters = { market, sinceIso };
  const [overview, byNiche, byTemplate, byChannel] = await Promise.all([
    getFunnelOverview(filters),
    getFunnelByNiche(filters),
    getFunnelByTemplate(filters),
    getFunnelByChannel(filters),
  ]);
  const marketLabel =
    market === "all" ? "All markets" : market.toUpperCase();
  const scopeLabel = `${marketLabel} · ${period}`;
  return { overview, byNiche, byTemplate, byChannel, scopeLabel };
}

// ============================================================
// LinkedIn-first import pipeline (Sprint 5, option B)
// Phase 1: one non-blocking Apify run for the whole list (.start) + poll.
// Phase 2: chunked Sonnet → YouTube → routing → DB (5 profiles / call).
// ============================================================

import {
  startLinkedInScrape,
  getScrapeRunStatus,
  listScrapedProfiles,
} from "@/lib/linkedin/harvest";
import { extractYoutubeFromLinkedin } from "@/lib/linkedin/extractYoutube";
import { resolveYoutubeChannel } from "@/lib/linkedin/resolve";
import {
  enrichProfilesChunk,
  type NoChannelEntry,
} from "@/lib/linkedin/import";

function linkedinConfigError(): string | null {
  if (!isApifyConfigured()) return "APIFY_API_TOKEN not configured";
  if (!isClaudeConfigured()) return "ANTHROPIC_API_KEY not configured";
  const yt = process.env.YOUTUBE_API_KEY;
  if (!yt || yt === "placeholder_change_me")
    return "YOUTUBE_API_KEY not configured";
  return null;
}

export interface StartLinkedinImportResult {
  runId: string | null;
  datasetId: string | null;
  submitted: number;
  error?: string;
}

export async function startLinkedinImport(
  urls: string[],
): Promise<StartLinkedinImportResult> {
  const cfg = linkedinConfigError();
  if (cfg) return { runId: null, datasetId: null, submitted: 0, error: cfg };
  const clean = urls.map((u) => u.trim()).filter(Boolean);
  if (clean.length === 0) {
    return {
      runId: null,
      datasetId: null,
      submitted: 0,
      error: "No LinkedIn URLs to import",
    };
  }
  try {
    const { runId, datasetId } = await startLinkedInScrape(clean);
    return { runId, datasetId, submitted: clean.length };
  } catch (e) {
    return {
      runId: null,
      datasetId: null,
      submitted: 0,
      error: `Apify start failed: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

export interface LinkedinRunStatusResult {
  status: string;
  ready: boolean;
  failed: boolean;
  error?: string;
}

export async function getLinkedinRunStatus(
  runId: string,
): Promise<LinkedinRunStatusResult> {
  try {
    const s = await getScrapeRunStatus(runId);
    return {
      status: s.status,
      ready: s.ready,
      failed: s.failed,
      error: s.failed ? `Apify run ${s.status}` : undefined,
    };
  } catch (e) {
    return {
      status: "ERROR",
      ready: false,
      failed: true,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export interface EnrichLinkedinChunkResult {
  processed: number;
  inserted: number;
  needsReview: number;
  alreadyExisted: number;
  errors: number;
  noChannel: NoChannelEntry[];
  searchListCalls: number;
  nextCursor: number;
  total: number;
  remaining: number;
  done: boolean;
  error?: string;
}

export async function enrichLinkedinChunk(
  datasetId: string,
  cursor: number,
  limit: number = 5,
): Promise<EnrichLinkedinChunkResult> {
  const base: EnrichLinkedinChunkResult = {
    processed: 0,
    inserted: 0,
    needsReview: 0,
    alreadyExisted: 0,
    errors: 0,
    noChannel: [],
    searchListCalls: 0,
    nextCursor: cursor,
    total: 0,
    remaining: 0,
    done: true,
  };
  const cfg = linkedinConfigError();
  if (cfg) return { ...base, error: cfg };
  const apiKey = process.env.YOUTUBE_API_KEY ?? "";
  try {
    const { profiles, total, read } = await listScrapedProfiles(
      datasetId,
      cursor,
      limit,
    );
    const chunk = await enrichProfilesChunk(
      profiles,
      {
        extractYoutube: extractYoutubeFromLinkedin,
        resolveChannel: (extraction, profile) =>
          resolveYoutubeChannel(extraction, profile, apiKey),
        findLeadByLinkedin,
        upsertLead,
      },
      400,
    );
    const nextCursor = cursor + read;
    const done = read === 0 || nextCursor >= total;
    if (done) {
      revalidatePath("/import-linkedin");
      revalidatePath("/leads");
    }
    return {
      ...chunk,
      nextCursor,
      total,
      remaining: Math.max(0, total - nextCursor),
      done,
    };
  } catch (e) {
    return {
      ...base,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
