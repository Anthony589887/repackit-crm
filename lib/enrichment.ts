import { extractEmails } from './contacts';
import type { Lead } from './db';

export interface EnrichResult {
  email: string | null;
  instagram: { handle: string; url: string } | null;
  linkedin: string | null;
  allLinks: string[];
  failed: boolean;
}

const INVALID_IG = new Set([
  'p',
  'reel',
  'reels',
  'stories',
  'explore',
  'tv',
  'accounts',
  'about',
  'directory',
  'developer',
  'legal',
  'privacy',
]);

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
        !node.includes('googleusercontent.com')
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

export async function fetchAboutPage(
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

export async function enrichLead(lead: Lead): Promise<EnrichResult> {
  const html = await fetchAboutPage(lead.channel_id, lead.custom_url);
  if (!html) {
    return { email: null, instagram: null, linkedin: null, allLinks: [], failed: true };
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

  const igFromHtml =
    haystack.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]+)/gi) ?? [];
  const liFromHtml =
    haystack.match(/https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/gi) ?? [];

  const candidateUrls = new Set<string>([...urls, ...igFromHtml, ...liFromHtml]);

  let instagram: { handle: string; url: string } | null = null;
  let linkedin: string | null = null;
  const emails = new Set<string>();

  for (const u of candidateUrls) {
    if (!instagram) {
      const im = u.match(/instagram\.com\/([a-zA-Z0-9_.]+)/i);
      if (im) {
        const handle = im[1];
        if (
          handle &&
          handle.length >= 2 &&
          handle.length <= 30 &&
          !INVALID_IG.has(handle.toLowerCase())
        ) {
          instagram = { handle, url: `https://instagram.com/${handle}` };
        }
      }
    }
    if (!linkedin) {
      const lm = u.match(/linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/i);
      if (lm) linkedin = u.startsWith('http') ? u : `https://${lm[0]}`;
    }
    if (u.startsWith('mailto:')) {
      for (const e of extractEmails(u.slice(7))) emails.add(e);
    }
  }

  for (const e of extractEmails(haystack)) emails.add(e);

  return {
    email: [...emails][0] ?? null,
    instagram,
    linkedin,
    allLinks: [...candidateUrls],
    failed: false,
  };
}
