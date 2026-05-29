import { mapResolvedToLead } from './mapToLead';
import type { LinkedInProfile } from './harvest';
import type { YoutubeExtraction } from './extractYoutube';
import type { ResolveResult } from './resolve';
import type { Lead, UpsertLeadInput } from '../db';

export interface NoChannelEntry {
  firstName: string | null;
  lastName: string | null;
  linkedinUrl: string;
}

export interface ChunkResult {
  processed: number;
  inserted: number; // new leads added
  needsReview: number; // subset of inserted flagged needs_review
  alreadyExisted: number; // skipped — linkedin_url already a lead (cross-flow dedup)
  errors: number; // per-profile failures swallowed
  noChannel: NoChannelEntry[]; // scraped but no YouTube channel → not inserted
  searchListCalls: number; // YouTube search.list units used (quota visibility)
}

// YouTube/Sonnet/DB calls are injected so the orchestration is unit-testable
// without real API calls.
export interface ChunkDeps {
  extractYoutube: (profile: LinkedInProfile) => Promise<YoutubeExtraction>;
  resolveChannel: (
    extraction: YoutubeExtraction,
    profile: LinkedInProfile,
  ) => Promise<ResolveResult>;
  findLeadByLinkedin: (url: string) => Promise<Lead | null>;
  upsertLead: (input: UpsertLeadInput) => Promise<Lead>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Enrich one chunk of already-scraped profiles: dedup → Sonnet → YouTube →
// route. Resumable across re-runs: a profile whose linkedin_url is already a
// lead is skipped BEFORE the paid Sonnet/YouTube calls (cross-flow dedup, and
// re-running a partially-done import is cheap + creates no duplicates).
// Per-profile try/catch so one failure never aborts the chunk or the loop.
export async function enrichProfilesChunk(
  profiles: LinkedInProfile[],
  deps: ChunkDeps,
  delayMs = 0,
): Promise<ChunkResult> {
  const result: ChunkResult = {
    processed: 0,
    inserted: 0,
    needsReview: 0,
    alreadyExisted: 0,
    errors: 0,
    noChannel: [],
    searchListCalls: 0,
  };

  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];
    result.processed++;
    try {
      const existing = await deps.findLeadByLinkedin(profile.linkedinUrl);
      if (existing) {
        result.alreadyExisted++;
        continue;
      }

      const extraction = await deps.extractYoutube(profile);
      const resolved = await deps.resolveChannel(extraction, profile);
      result.searchListCalls += resolved.searchListCalls;

      if (!resolved.found) {
        result.noChannel.push({
          firstName: profile.firstName,
          lastName: profile.lastName,
          linkedinUrl: profile.linkedinUrl,
        });
        continue;
      }

      await deps.upsertLead(mapResolvedToLead(profile, resolved));
      result.inserted++;
      if (resolved.needsReview) result.needsReview++;
    } catch {
      // Swallow one profile's failure and keep going (repo pattern).
      result.errors++;
    }
    if (delayMs > 0 && i < profiles.length - 1) await sleep(delayMs);
  }

  return result;
}

// URLs submitted to Apify but absent from the result dataset (private profile,
// scrape error) — deliberately distinct from "scraped but no YouTube channel".
export function computeNotScraped(submitted: number, scrapedTotal: number): number {
  return Math.max(0, submitted - scrapedTotal);
}
