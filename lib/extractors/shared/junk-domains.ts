// Domains that are NEVER a creator's personal website.
// Substring matching is used at the call site (validateWebsite), so
// listing the bare apex domain covers subdomains too (e.g. listing
// 'instagram.com' also rejects 'www.instagram.com').
export const JUNK_WEBSITE_DOMAINS: ReadonlySet<string> = new Set<string>([
  // Social and video platforms
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'facebook.com',
  'fb.com',
  'linkedin.com',
  'snapchat.com',
  'pinterest.com',
  'reddit.com',
  'twitch.tv',
  'discord.com',
  'discord.gg',
  'telegram.org',
  't.me',
  'whatsapp.com',
  // Google CDN and infra
  'gstatic.com',
  'googleusercontent.com',
  'ggpht.com',
  'ytimg.com',
  'googlevideo.com',
  'google.com',
  'goo.gl',
  // AWS / generic CDN
  'cloudfront.net',
  'amazonaws.com',
  'akamaized.net',
  // Hosted website builders (not a real personal domain)
  'wixsite.com',
  'weebly.com',
  'wordpress.com',
  'blogspot.com',
  'tumblr.com',
  'medium.com',
  // URL shorteners and link aggregators (handle separately later if needed)
  'bit.ly',
  'tinyurl.com',
  'rebrand.ly',
  'lnk.bio',
  'linktr.ee',
  'beacons.ai',
  'campsite.bio',
  'allmylinks.com',
  // Creator monetization / storefronts (a creator may have a page there
  // but it is not their personal site).
  'patreon.com',
  'ko-fi.com',
  'kofi.com',
  'gumroad.com',
  'stan.store',
  // Marketplaces / affiliate
  'amazon.com',
  'amzn.to',
  // Music platforms
  'open.spotify.com',
  'music.apple.com',
  'soundcloud.com',
  // Misc social
  'threads.net',
  'wa.me',
  'telegram.me',
  // Google internal
  'googleapis.com',
]);

// Strict apex/subdomain match: a domain is junk if it equals one of the
// junk entries OR if it ends with `.<entry>`. Substring match would
// over-reject (e.g. "myinstagram.com" would be flagged as junk just
// because it contains "instagram.com").
export function isJunkDomain(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^www\./, '');
  for (const junk of JUNK_WEBSITE_DOMAINS) {
    if (lower === junk || lower.endsWith('.' + junk)) return true;
  }
  return false;
}
