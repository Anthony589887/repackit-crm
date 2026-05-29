import { getClient, isApifyConfigured } from '../apify';

// Actor: harvestapi/linkedin-profile-scraper (no-cookie mode).
// Input field for the profile URLs is `urls`; `profileScraperMode` selects the
// no-email tier. The mode string below is the option label from the actor's
// input schema — verify it against the first real run, since a wrong enum
// value silently changes the (paid) scrape tier.
const ACTOR_ID = 'harvestapi/linkedin-profile-scraper';
const PROFILE_SCRAPER_MODE = 'Profile details no email ($4 per 1k)';

export interface LinkedInExperience {
  position: string | null;
  companyName: string | null;
  description: string | null;
}

export interface LinkedInProfile {
  linkedinUrl: string;
  firstName: string | null;
  lastName: string | null;
  headline: string | null;
  about: string | null;
  experiences: LinkedInExperience[];
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

// Pure map from one native HarvestAPI dataset item to LinkedInProfile.
// Exported so the mapping is testable against fixtures without an Apify run.
export function mapApifyItemToProfile(
  item: Record<string, unknown>,
): LinkedInProfile {
  const rawExp: unknown[] = Array.isArray(item.experience)
    ? (item.experience as unknown[])
    : [];
  const experiences: LinkedInExperience[] = rawExp.map((e) => {
    const exp = (e ?? {}) as Record<string, unknown>;
    return {
      position: asString(exp.position),
      companyName: asString(exp.companyName),
      description: asString(exp.description),
    };
  });

  // linkedinUrl is the cross-flow dedup key; fall back to building it from the
  // public identifier slug if the actor omits the canonical URL.
  const publicId = asString(item.publicIdentifier);
  const linkedinUrl =
    asString(item.linkedinUrl) ??
    (publicId ? `https://www.linkedin.com/in/${publicId}` : '');

  return {
    linkedinUrl,
    firstName: asString(item.firstName),
    lastName: asString(item.lastName),
    headline: asString(item.headline),
    about: asString(item.about),
    experiences,
  };
}

export async function fetchLinkedInProfiles(
  urls: string[],
): Promise<LinkedInProfile[]> {
  if (urls.length === 0 || !isApifyConfigured()) return [];

  const client = getClient();
  // .call() blocks until the Apify run finishes. The run executes on Apify's
  // infra (not Vercel), so a slow scrape can exceed the Server Action wall
  // clock — Sprint 5 keeps the chunk small (5 URLs) to stay under the limit.
  const run = await client.actor(ACTOR_ID).call({
    urls,
    profileScraperMode: PROFILE_SCRAPER_MODE,
  });

  const { items } = await client.dataset(run.defaultDatasetId).listItems();

  const out: LinkedInProfile[] = [];
  for (const item of items) {
    try {
      const profile = mapApifyItemToProfile(item as Record<string, unknown>);
      if (profile.linkedinUrl) out.push(profile);
    } catch {
      // Swallow a single malformed item and keep going (repo pattern).
    }
  }
  return out;
}

// ----- Async run control for the import pipeline (Sprint 5, option B) -----
// One Apify run scrapes the whole list (cold-start amortized once); the run is
// non-blocking (.start) and polled, so no Server Action ever blocks on it.

const TERMINAL_FAILURE_STATUSES = new Set(['FAILED', 'TIMED-OUT', 'ABORTED']);

// Pure status interpretation — Apify run statuses → ready/failed. Exported for
// tests (a stuck/failed run must not spin the client poll forever).
export function interpretRunStatus(status: string): {
  ready: boolean;
  failed: boolean;
} {
  return {
    ready: status === 'SUCCEEDED',
    failed: TERMINAL_FAILURE_STATUSES.has(status),
  };
}

export async function startLinkedInScrape(
  urls: string[],
): Promise<{ runId: string; datasetId: string }> {
  const client = getClient();
  const run = await client.actor(ACTOR_ID).start({
    urls,
    profileScraperMode: PROFILE_SCRAPER_MODE,
  });
  return { runId: run.id, datasetId: run.defaultDatasetId };
}

export interface ScrapeRunStatus {
  status: string;
  ready: boolean;
  failed: boolean;
}

export async function getScrapeRunStatus(runId: string): Promise<ScrapeRunStatus> {
  const client = getClient();
  const run = await client.run(runId).get();
  const status = run?.status ?? 'UNKNOWN';
  return { status, ...interpretRunStatus(status) };
}

// Reads a slice of the run's dataset. `read` is the raw item count in the slice
// (the caller advances the cursor by this, NOT by profiles.length, so filtered
// items don't get re-read); `total` is the full dataset size.
export async function listScrapedProfiles(
  datasetId: string,
  offset: number,
  limit: number,
): Promise<{ profiles: LinkedInProfile[]; total: number; read: number }> {
  const client = getClient();
  const { items, total } = await client.dataset(datasetId).listItems({ offset, limit });
  const profiles: LinkedInProfile[] = [];
  for (const item of items) {
    try {
      const profile = mapApifyItemToProfile(item as Record<string, unknown>);
      if (profile.linkedinUrl) profiles.push(profile);
    } catch {
      // skip a malformed item
    }
  }
  return { profiles, total, read: items.length };
}
