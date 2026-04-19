import { updateLeadContacts, type Lead } from './db';
import {
  extractEmailFromProfile,
  extractWebsiteFromProfile,
  fetchInstagramProfiles,
  type ApifyInstagramProfile,
} from './apify';
import {
  isZeroBounceConfigured,
  shouldDiscardEmail,
  verifyEmail,
} from './emailVerify';
import { extractEmails } from './extractors/email';
import { extractInstagram } from './extractors/instagram';
import { extractLinkedinUrls } from './extractors/linkedin';
import {
  extractWebsites,
  normalizeWebsite,
  validateWebsite,
} from './extractors/website';

/**
 * Verify an email candidate before storing it.
 * Returns the validated email + status, or null if it should be discarded.
 */
async function verifyBeforeStore(
  email: string,
): Promise<{ email: string | null; status: string | null }> {
  if (!isZeroBounceConfigured()) {
    return { email, status: null };
  }
  try {
    const r = await verifyEmail(email);
    if (shouldDiscardEmail(r.status)) {
      console.log(`[Email] ❌ Invalid discarded: ${email} (${r.status})`);
      return { email: null, status: r.status };
    }
    return { email, status: r.status };
  } catch {
    return { email, status: null };
  }
}

// -------- URL helpers --------
// Picks the first link from a pre-extracted list that looks like a real
// personal site. Validation (scheme, junk-domain, known TLD) is delegated
// to the centralized website extractor so the rules stay in one place.
export function findWebsiteUrl(links: string[]): string | null {
  for (const raw of links) {
    if (!raw || typeof raw !== 'string') continue;
    const url = raw.trim();
    if (!url) continue;
    if (validateWebsite(url)) return normalizeWebsite(url);
  }
  return null;
}

// -------- Level 2: YouTube About page --------
function findAllUrls(obj: unknown): string[] {
  const urls: string[] = [];
  function walk(node: unknown): void {
    if (typeof node === 'string') {
      if (node.includes('youtube.com/redirect') && node.includes('q=')) {
        const m = node.match(/[?&]q=([^&]+)/);
        if (m) {
          try {
            urls.push(decodeURIComponent(m[1]));
          } catch {
            /* ignore */
          }
        }
      } else if (
        node.startsWith('http') &&
        !node.includes('youtube.com') &&
        !node.includes('googleapis.com') &&
        !node.includes('ggpht.com') &&
        !node.includes('googleusercontent.com') &&
        !node.includes('googlevideo.com') &&
        !node.includes('ytimg.com') &&
        !node.includes('gstatic.com')
      ) {
        urls.push(node);
      }
    } else if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      Object.values(node as Record<string, unknown>).forEach(walk);
    }
  }
  walk(obj);
  return [...new Set(urls)];
}

function collectStringsFromJson(obj: unknown, limit = 5_000_000): string {
  const parts: string[] = [];
  let size = 0;
  function walk(node: unknown): void {
    if (size > limit) return;
    if (typeof node === 'string') {
      parts.push(node);
      size += node.length;
    } else if (Array.isArray(node)) {
      for (const n of node) walk(n);
    } else if (node && typeof node === 'object') {
      for (const v of Object.values(node as Record<string, unknown>)) walk(v);
    }
  }
  walk(obj);
  return parts.join('\n');
}

export async function fetchAboutPageRaw(
  channelId: string,
  customUrl: string | null,
): Promise<string | null> {
  const pathSuffix = customUrl
    ? customUrl.startsWith('@')
      ? customUrl
      : `@${customUrl}`
    : `channel/${channelId}`;
  const url = `https://www.youtube.com/${pathSuffix}/about`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9',
      },
      signal: controller.signal,
    });
    if (res.status !== 200) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export interface AboutPageResult {
  success: boolean;
  links: string[];
  email: string | null;
  instagramHandle: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
}

export async function fetchAboutPage(
  channelId: string,
  customUrl: string | null,
): Promise<AboutPageResult> {
  const html = await fetchAboutPageRaw(channelId, customUrl);
  if (!html) {
    return {
      success: false,
      links: [],
      email: null,
      instagramHandle: null,
      linkedinUrl: null,
      websiteUrl: null,
    };
  }

  let jsonObj: unknown = null;
  const m = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
  if (m) {
    try {
      jsonObj = JSON.parse(m[1]);
    } catch {
      jsonObj = null;
    }
  }

  let urls: string[] = [];
  let haystack = html;
  if (jsonObj) {
    urls = findAllUrls(jsonObj);
    haystack = collectStringsFromJson(jsonObj) + '\n' + html;
  }

  // Single source of truth for IG / LinkedIn extraction. We run the
  // hardened extractors on the full haystack (HTML + JSON strings) and
  // keep the highest-confidence result.
  const igResults = extractInstagram(haystack);
  const liResults = extractLinkedinUrls(haystack);

  const instagramHandle: string | null = igResults[0]?.value ?? null;
  const linkedinUrl: string | null = liResults[0]?.value ?? null;

  // Build the candidate URL list for downstream use (website detection,
  // diagnostics). Reconstruct canonical IG/LI URLs from the extractor
  // values so the list always contains normalized strings.
  const candidateUrls = [
    ...new Set<string>([
      ...urls,
      ...igResults.map((r) => `https://instagram.com/${r.value}`),
      ...liResults.map((r) => r.value),
    ]),
  ];

  // Email collection: mailto: links + raw text on the full haystack.
  // The extractor already filters junk (noreply, placeholders, etc.).
  const emails = new Set<string>();
  for (const u of candidateUrls) {
    if (u.startsWith('mailto:')) {
      for (const e of extractEmails(u.slice(7)).map((r) => r.value)) {
        emails.add(e);
      }
    }
  }
  for (const e of extractEmails(haystack).map((r) => r.value)) {
    emails.add(e);
  }

  const websiteUrl = findWebsiteUrl(candidateUrls);

  return {
    success: true,
    links: candidateUrls,
    email: [...emails][0] ?? null,
    instagramHandle,
    linkedinUrl,
    websiteUrl,
  };
}

// -------- Level 3: Instagram bio --------
export interface InstagramBioResult {
  success: boolean;
  rateLimited: boolean;
  bio: string | null;
  email: string | null;
  website: string | null;
  error?: string;
}

export async function fetchInstagramBio(
  handle: string,
): Promise<InstagramBioResult> {
  const url = `https://www.instagram.com/${handle}/`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        Connection: 'keep-alive',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
      },
      redirect: 'follow',
      signal: controller.signal,
    });

    const finalUrl = response.url;
    if (
      response.status === 429 ||
      finalUrl.includes('/accounts/login') ||
      finalUrl.includes('/challenge')
    ) {
      return {
        success: false,
        rateLimited: true,
        bio: null,
        email: null,
        website: null,
        error: 'blocked_or_private',
      };
    }
    if (!response.ok) {
      return {
        success: false,
        rateLimited: false,
        bio: null,
        email: null,
        website: null,
        error: `HTTP ${response.status}`,
      };
    }

    const html = await response.text();

    const ogMatch = html.match(
      /<meta\s+property="og:description"\s+content="([^"]*?)"\s*\/?>/i,
    );
    const metaMatch = html.match(
      /<meta\s+name="description"\s+content="([^"]*?)"\s*\/?>/i,
    );
    const bioText = ogMatch?.[1] || metaMatch?.[1] || '';

    const jsonLdMatch = html.match(
      /<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
    );
    let jsonBio = '';
    if (jsonLdMatch) {
      try {
        const jsonData = JSON.parse(jsonLdMatch[1]);
        jsonBio =
          (typeof jsonData.description === 'string' && jsonData.description) ||
          (jsonData.mainEntity?.description as string | undefined) ||
          '';
      } catch {
        /* ignore */
      }
    }

    // Also decode common HTML entities in bio text
    const decoded = `${bioText} ${jsonBio}`
      .replace(/&amp;/g, '&')
      .replace(/&#x2F;/g, '/')
      .replace(/&#x40;/g, '@')
      .replace(/&#64;/g, '@')
      .replace(/&quot;/g, '"');

    // Email + website extraction delegated to the centralized extractors,
    // which already filter junk domains and require a real scheme/www
    // prefix (so "Mr.Smith"-style false positives can't slip through).
    const emails = extractEmails(decoded).map((r) => r.value);
    const websites = extractWebsites(decoded);

    return {
      success: true,
      rateLimited: false,
      bio: decoded.trim() || null,
      email: emails[0] ?? null,
      website: websites[0]?.value ?? null,
    };
  } catch (err) {
    return {
      success: false,
      rateLimited: false,
      bio: null,
      email: null,
      website: null,
      error: (err as Error).message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

// -------- Level 4: Personal website --------
export interface WebsiteEmailResult {
  success: boolean;
  email: string | null;
  error?: string;
}

export async function fetchWebsiteEmail(
  websiteUrl: string,
): Promise<WebsiteEmailResult> {
  let url = websiteUrl.trim();
  if (!url.startsWith('http')) url = 'https://' + url;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'text/html',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      return { success: false, email: null, error: `HTTP ${response.status}` };
    }
    const html = await response.text();
    // Junk filtering is applied internally by the extractor.
    const emails = extractEmails(html).map((r) => r.value);
    return { success: true, email: emails[0] ?? null };
  } catch (err) {
    return {
      success: false,
      email: null,
      error: (err as Error).message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

// -------- Cascade orchestrator --------
export type EnrichLevel = 'about_page' | 'instagram_bio' | 'website';

export interface FullEnrichmentResult {
  // Final values (merged with existing lead data)
  email: string | null;
  emailSource: string | null;
  instagramHandle: string | null;
  instagramUrl: string | null;
  instagramSource: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
  allLinks: string[];
  // Flags to persist
  aboutPageFetched: number;
  igBioFetched: number;
  websiteFetched: number;
  // Per-run telemetry
  levelsAttempted: EnrichLevel[];
  levelsSucceeded: EnrichLevel[];
  emailFoundAt: EnrichLevel | 'description' | null;
  igRateLimited: boolean;
  // Diffs for the run (what was newly added)
  newEmail: boolean;
  newInstagram: boolean;
  newLinkedin: boolean;
  newWebsite: boolean;
  // ZeroBounce status for newly-found email (null = not verified)
  emailVerified: string | null;
  emailVerifiedAt: string | null;
}

export interface EnrichOptions {
  // If the caller has already hit an IG rate limit earlier in the batch,
  // skip Level 3 for this lead.
  skipInstagramBio?: boolean;
}

export async function enrichLeadFull(
  lead: Lead,
  options: EnrichOptions = {},
): Promise<FullEnrichmentResult> {
  const existingLinks: string[] = lead.all_links
    ? (() => {
        try {
          const parsed = JSON.parse(lead.all_links);
          return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
        } catch {
          return [];
        }
      })()
    : [];

  const out: FullEnrichmentResult = {
    email: lead.email,
    emailSource: lead.email_source,
    instagramHandle: lead.instagram_handle,
    instagramUrl: lead.instagram_url,
    instagramSource: lead.instagram_source,
    linkedinUrl: lead.linkedin_url,
    websiteUrl: lead.website_url,
    allLinks: existingLinks,
    aboutPageFetched: lead.about_page_fetched,
    igBioFetched: lead.ig_bio_fetched,
    websiteFetched: lead.website_fetched,
    levelsAttempted: [],
    levelsSucceeded: [],
    emailFoundAt: lead.email ? 'description' : null,
    igRateLimited: false,
    newEmail: false,
    newInstagram: false,
    newLinkedin: false,
    newWebsite: false,
    emailVerified: null,
    emailVerifiedAt: null,
  };

  // ---- Level 2: About page ----
  if (!out.aboutPageFetched) {
    out.levelsAttempted.push('about_page');
    const r = await fetchAboutPage(lead.channel_id, lead.custom_url);
    out.aboutPageFetched = 1;
    if (r.success) {
      out.levelsSucceeded.push('about_page');
      out.allLinks = [...new Set([...out.allLinks, ...r.links])];

      if (!out.email && r.email) {
        out.email = r.email;
        out.emailSource = 'about_page';
        out.emailFoundAt = 'about_page';
        out.newEmail = true;
      }
      if (!out.instagramHandle && r.instagramHandle) {
        out.instagramHandle = r.instagramHandle;
        out.instagramUrl = `https://instagram.com/${r.instagramHandle}`;
        out.instagramSource = 'about_links';
        out.newInstagram = true;
      }
      if (!out.linkedinUrl && r.linkedinUrl) {
        out.linkedinUrl = r.linkedinUrl;
        out.newLinkedin = true;
      }
      if (!out.websiteUrl) {
        const w = r.websiteUrl ?? findWebsiteUrl(out.allLinks);
        if (w) {
          out.websiteUrl = w;
          out.newWebsite = true;
        }
      }
    }
  } else if (!out.websiteUrl) {
    // Lead already had an about fetch but no website_url computed yet;
    // compute from stored links.
    const w = findWebsiteUrl(out.allLinks);
    if (w) {
      out.websiteUrl = w;
      out.newWebsite = true;
    }
  }

  // ---- Level 3: Instagram bio ----
  const shouldTryIg =
    !out.email &&
    out.instagramHandle &&
    !out.igBioFetched &&
    !options.skipInstagramBio;
  if (shouldTryIg && out.instagramHandle) {
    out.levelsAttempted.push('instagram_bio');
    const r = await fetchInstagramBio(out.instagramHandle);
    out.igBioFetched = 1;
    if (r.rateLimited) {
      out.igRateLimited = true;
    } else if (r.success) {
      out.levelsSucceeded.push('instagram_bio');
      if (!out.email && r.email) {
        out.email = r.email;
        out.emailSource = 'instagram_bio';
        out.emailFoundAt = 'instagram_bio';
        out.newEmail = true;
      }
      if (!out.websiteUrl && r.website) {
        out.websiteUrl = r.website;
        out.newWebsite = true;
      }
    }
  }

  // ---- Level 4: Website ----
  if (!out.email && out.websiteUrl && !out.websiteFetched) {
    out.levelsAttempted.push('website');
    const r = await fetchWebsiteEmail(out.websiteUrl);
    out.websiteFetched = 1;
    if (r.success) {
      out.levelsSucceeded.push('website');
      if (!out.email && r.email) {
        out.email = r.email;
        out.emailSource = 'website';
        out.emailFoundAt = 'website';
        out.newEmail = true;
      }
    }
  }

  // ---- Post-step: ZeroBounce verification for newly-found emails ----
  if (out.newEmail && out.email) {
    const v = await verifyBeforeStore(out.email);
    if (v.email === null) {
      // Discard — do not store.
      out.email = null;
      out.emailSource = null;
      out.emailFoundAt = null;
      out.newEmail = false;
      out.emailVerified = v.status;
      out.emailVerifiedAt = new Date().toISOString();
    } else if (v.status) {
      out.emailVerified = v.status;
      out.emailVerifiedAt = new Date().toISOString();
    }
  }

  return out;
}

// -------- Backwards-compatible shape (unused by new code, kept if imported) --------
export interface EnrichResult {
  email: string | null;
  instagram: { handle: string; url: string } | null;
  linkedin: string | null;
  allLinks: string[];
  failed: boolean;
}

// -------- Apify batch enrichment (Level 3 via official API) --------
export interface ApifyBatchResult {
  processed: number;
  emailsFound: number;
  websitesFound: number;
  errors: number;
}

/**
 * Enrich a batch of leads via Apify Instagram Profile Scraper.
 * Only acts on leads that have an IG handle, no email yet, and ig_bio_fetched=0.
 * One Apify run handles the whole batch → drastically lower cost/latency vs
 * the direct fetch loop.
 */
export async function enrichBatchViaApify(
  leads: Lead[],
): Promise<ApifyBatchResult> {
  const eligible = leads.filter(
    (l) => l.instagram_handle && !l.email && !l.ig_bio_fetched,
  );
  if (eligible.length === 0) {
    return { processed: 0, emailsFound: 0, websitesFound: 0, errors: 0 };
  }

  const handles = [...new Set(eligible.map((l) => l.instagram_handle!))];

  let profiles: Map<string, ApifyInstagramProfile>;
  try {
    profiles = await fetchInstagramProfiles(handles);
  } catch (error) {
    console.error('[Apify] Error fetching profiles:', error);
    return {
      processed: 0,
      emailsFound: 0,
      websitesFound: 0,
      errors: eligible.length,
    };
  }

  let emailsFound = 0;
  let websitesFound = 0;
  let errors = 0;

  for (const lead of eligible) {
    const handle = lead.instagram_handle!.toLowerCase();
    const profile = profiles.get(handle);

    if (!profile) {
      errors++;
      // Mark as fetched anyway so we don't retry.
      await updateLeadContacts(lead.id, { ig_bio_fetched: 1 });
      continue;
    }

    const email = extractEmailFromProfile(profile);
    const website = extractWebsiteFromProfile(profile);

    const updates: Parameters<typeof updateLeadContacts>[1] = {
      ig_bio_fetched: 1,
      enriched_at: new Date().toISOString(),
    };

    if (email && !lead.email) {
      const v = await verifyBeforeStore(email);
      if (v.email) {
        updates.email = v.email;
        updates.email_source = 'apify_instagram';
        if (v.status) {
          (updates as Record<string, unknown>).email_verified = v.status;
          (updates as Record<string, unknown>).email_verified_at = new Date().toISOString();
        }
        emailsFound++;
      } else if (v.status) {
        // Verified as invalid — record the verdict so we don't retry.
        (updates as Record<string, unknown>).email_verified = v.status;
        (updates as Record<string, unknown>).email_verified_at = new Date().toISOString();
      }
    }
    if (website && !lead.website_url) {
      updates.website_url = website;
      websitesFound++;
    }

    await updateLeadContacts(lead.id, updates);
  }

  return { processed: eligible.length, emailsFound, websitesFound, errors };
}
