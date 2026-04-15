"use server";

import {
  deleteLeadById,
  getDistinctNiches,
  getLeads,
  getStats,
  getUnenrichedLeads,
  updateLeadContacts,
  updateLeadIcp as dbUpdateLeadIcp,
  updateLeadNotes,
  updateLeadStatus,
  upsertLead,
  reclassifyUnassigned,
  db,
  type Lead,
  type Stats,
} from "@/lib/db";
import {
  channelToLead,
  getChannelDetails,
  searchChannels,
  YouTubeApiError,
} from "@/lib/youtube";
import { enrichLead } from "@/lib/enrichment";
import type { Icp } from "@/lib/icp";
import type { InValue } from "@libsql/client";

export interface ActionFilters {
  niche?: string;
  status?: string;
  hasEmail?: boolean;
  hasInstagram?: boolean;
  search?: string;
  icp?: Icp | "unclassified";
}

export async function getFilteredLeads(filters: ActionFilters): Promise<Lead[]> {
  const leads = await getLeads({
    niche: filters.niche,
    status: filters.status,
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
    const lead = channelToLead(ch, niche, query, icp);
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

  return {
    found: channels.length,
    inRange,
    imported,
    skipped,
    withEmail,
    withInstagram,
  };
}

// --- Enrich from UI (small batches to fit Vercel timeout) ---
export interface EnrichUiResult {
  processed: number;
  emailsFound: number;
  instagramsFound: number;
  linkedinsFound: number;
  failed: number;
  remaining: number;
}

export async function enrichFromUi(limit: number): Promise<EnrichUiResult> {
  const cap = Math.min(Math.max(1, limit), 5);
  const leads = await getUnenrichedLeads(cap);

  let emailsFound = 0;
  let instagramsFound = 0;
  let linkedinsFound = 0;
  let failed = 0;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    try {
      const result = await enrichLead(lead);
      if (result.failed) {
        failed++;
      } else {
        const updates: Parameters<typeof updateLeadContacts>[1] = {
          about_page_fetched: 1,
          enriched_at: new Date().toISOString(),
          all_links: result.allLinks.length
            ? JSON.stringify(result.allLinks)
            : null,
        };
        if (!lead.email && result.email) {
          updates.email = result.email;
          updates.email_source = "about_page";
          emailsFound++;
        }
        if (!lead.instagram_handle && result.instagram) {
          updates.instagram_handle = result.instagram.handle;
          updates.instagram_url = result.instagram.url;
          updates.instagram_source = "about_page";
          instagramsFound++;
        }
        if (!lead.linkedin_url && result.linkedin) {
          updates.linkedin_url = result.linkedin;
          linkedinsFound++;
        }
        await updateLeadContacts(lead.id, updates);
      }
    } catch {
      failed++;
    }
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  // Remaining count for UI
  const remaining = (await getUnenrichedLeads(1000)).length;

  return {
    processed: leads.length,
    emailsFound,
    instagramsFound,
    linkedinsFound,
    failed,
    remaining,
  };
}
