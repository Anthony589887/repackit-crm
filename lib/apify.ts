import { ApifyClient } from 'apify-client';
import {
  extractEmails,
  normalizeEmail,
  validateEmail,
} from './extractors/email';
import { isJunkDomain } from './extractors/shared/junk-domains';
import { extractDomain } from './extractors/website';

export const getClient = (): ApifyClient => {
  const token = process.env.APIFY_API_TOKEN;
  if (!token || token === 'placeholder_change_me') {
    throw new Error('APIFY_API_TOKEN not configured');
  }
  return new ApifyClient({ token });
};

export function isApifyConfigured(): boolean {
  const t = process.env.APIFY_API_TOKEN;
  return !!t && t !== 'placeholder_change_me';
}

export interface ApifyInstagramProfile {
  username: string;
  biography: string | null;
  externalUrl: string | null;
  businessEmail: string | null;
  businessPhoneNumber: string | null;
  businessCategoryName: string | null;
  followersCount: number;
  followsCount: number;
  postsCount: number;
  isVerified: boolean;
  isBusinessAccount: boolean;
  fullName: string | null;
}

/**
 * Fetch Instagram profiles via Apify Instagram Profile Scraper.
 * Actor: apify/instagram-profile-scraper
 */
export async function fetchInstagramProfiles(
  handles: string[],
): Promise<Map<string, ApifyInstagramProfile>> {
  const client = getClient();

  const run = await client.actor('apify/instagram-profile-scraper').call(
    { usernames: handles },
    { timeout: 120, memory: 256 },
  );

  const { items } = await client.dataset(run.defaultDatasetId).listItems();

  const results = new Map<string, ApifyInstagramProfile>();
  for (const item of items) {
    const profile = item as Record<string, unknown>;
    const username = ((profile.username as string) || '').toLowerCase();
    if (!username) continue;
    results.set(username, {
      username,
      biography: (profile.biography as string) || null,
      externalUrl: (profile.externalUrl as string) || null,
      businessEmail: (profile.businessEmail as string) || null,
      businessPhoneNumber: (profile.businessPhoneNumber as string) || null,
      businessCategoryName: (profile.businessCategoryName as string) || null,
      followersCount: (profile.followersCount as number) || 0,
      followsCount: (profile.followsCount as number) || 0,
      postsCount: (profile.postsCount as number) || 0,
      isVerified: (profile.isVerified as boolean) || false,
      isBusinessAccount: (profile.isBusinessAccount as boolean) || false,
      fullName: (profile.fullName as string) || null,
    });
  }

  return results;
}

export function extractEmailFromProfile(
  profile: ApifyInstagramProfile,
): string | null {
  // Even when Apify returns a structured businessEmail, validate it: the
  // field is creator-supplied and can contain garbage like "name@domain"
  // or a typo'd address that ZeroBounce would later mark invalid.
  if (profile.businessEmail) {
    const candidate = normalizeEmail(profile.businessEmail);
    if (validateEmail(candidate)) return candidate;
  }
  if (profile.biography) {
    const matches = extractEmails(profile.biography);
    if (matches.length > 0) return matches[0].value;
  }
  return null;
}

export function extractWebsiteFromProfile(
  profile: ApifyInstagramProfile,
): string | null {
  if (!profile.externalUrl) return null;
  const domain = extractDomain(profile.externalUrl);
  if (!domain) return null;
  if (isJunkDomain(domain)) return null;
  return profile.externalUrl;
}
