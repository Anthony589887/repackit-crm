const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi;

const EMAIL_EXCLUDES = ['example', 'youremail', 'your@', 'email@email'];

const IG_URL_REGEX = /https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]+)/gi;
const IG_TEXT_REGEX =
  /(?:ig|insta|instagram)\s*[:\-]?\s*@?([a-zA-Z0-9_.]{2,30})|@([a-zA-Z0-9_.]{2,30})\s*\(?\s*(?:ig|insta|instagram)/gi;

const INVALID_IG_HANDLES = new Set([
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

const LINKEDIN_REGEX =
  /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9\-_%]+/gi;

export function extractEmails(text: string): string[] {
  if (!text) return [];
  const matches = text.match(EMAIL_REGEX) ?? [];
  const out = new Set<string>();
  for (const raw of matches) {
    const email = raw.toLowerCase();
    if (EMAIL_EXCLUDES.some((e) => email.includes(e))) continue;
    out.add(email);
  }
  return [...out];
}

function validIgHandle(handle: string): boolean {
  if (!handle) return false;
  const h = handle.toLowerCase();
  if (h.length < 2 || h.length > 30) return false;
  if (INVALID_IG_HANDLES.has(h)) return false;
  if (!/^[a-zA-Z0-9_.]+$/.test(handle)) return false;
  return true;
}

export function extractInstagram(
  text: string,
): { handle: string; url: string } | null {
  if (!text) return null;
  const candidates: string[] = [];

  let m: RegExpExecArray | null;
  IG_URL_REGEX.lastIndex = 0;
  while ((m = IG_URL_REGEX.exec(text)) !== null) {
    candidates.push(m[1]);
  }

  IG_TEXT_REGEX.lastIndex = 0;
  while ((m = IG_TEXT_REGEX.exec(text)) !== null) {
    const handle = m[1] ?? m[2];
    if (handle) candidates.push(handle);
  }

  for (const c of candidates) {
    if (validIgHandle(c)) {
      return { handle: c, url: `https://instagram.com/${c}` };
    }
  }
  return null;
}

export function extractLinkedin(text: string): string | null {
  if (!text) return null;
  const match = text.match(LINKEDIN_REGEX);
  return match?.[0] ?? null;
}

export interface ExtractedContacts {
  emails: string[];
  instagram: { handle: string; url: string } | null;
  linkedin: string | null;
}

export function extractAllContacts(text: string): ExtractedContacts {
  return {
    emails: extractEmails(text),
    instagram: extractInstagram(text),
    linkedin: extractLinkedin(text),
  };
}
