import type { LinkedInProfile } from './harvest';

// Sprint 3: extract a YouTube channel signal from a scraped LinkedIn profile
// using Sonnet. Mirrors the raw-fetch + defensive-parse pattern of
// lib/classify.ts, but uses the Sonnet model and a strict anti-hallucination
// prompt — a fabricated channel here means we contact the wrong creator.
const SONNET_MODEL = 'claude-sonnet-4-6';

export interface YoutubeExtraction {
  hasChannel: boolean;
  channelName: string | null;
  channelUrl: string | null;
  niche: string | null;
  sizeHints: string | null;
  searchQuery: string | null;
}

const EMPTY: YoutubeExtraction = {
  hasChannel: false,
  channelName: null,
  channelUrl: null,
  niche: null,
  sizeHints: null,
  searchQuery: null,
};

function coerceString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function buildPrompt(profile: LinkedInProfile): string {
  const fullName =
    [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Unknown';
  const exps = profile.experiences
    .map((e, i) => {
      const parts = [
        e.position ? `position: ${e.position}` : null,
        e.companyName ? `company: ${e.companyName}` : null,
        e.description ? `description: ${e.description}` : null,
      ].filter(Boolean);
      return parts.length ? `${i + 1}. ${parts.join(' | ')}` : null;
    })
    .filter(Boolean)
    .join('\n');

  return `You are analyzing a LinkedIn profile to determine whether this person runs a YouTube channel, based STRICTLY on the text provided.

PERSON: ${fullName}
HEADLINE: ${profile.headline ?? 'N/A'}
ABOUT: ${profile.about ?? 'N/A'}
EXPERIENCES:
${exps || 'N/A'}

Return a JSON object with EXACTLY these fields:
{
  "hasChannel": boolean,        // true ONLY if the text explicitly indicates this person has a YouTube channel
  "channelName": string|null,   // the channel name ONLY if explicitly written (e.g. «TECHNOVA»); else null
  "channelUrl": string|null,    // a YouTube URL ONLY if one literally appears in the text; else null
  "niche": string|null,         // the channel topic/niche if deducible (e.g. "cybersécurité", "cuisine"); else null
  "sizeHints": string|null,     // any explicit audience-size mention copied verbatim (e.g. "15000 abonnés"); else null
  "searchQuery": string|null    // see rules below
}

CRITICAL RULES — read carefully:
1. NEVER invent, complete, or guess. Do NOT fabricate a plausible-looking URL or channel name. If the information is not EXPLICITLY present in the text above, return null for that field. A false positive means we contact the WRONG creator.
2. channelUrl: fill ONLY if a literal youtube.com / youtu.be URL appears in the text. Otherwise null.
3. channelName: fill ONLY if an explicit channel name is present. A generic phrase like "créateur de contenu YouTube" is NOT a channel name → null.
4. searchQuery:
   - if channelUrl is present → null (we already have the URL).
   - else if channelName is present → use the channel name (most discriminant).
   - else if there is a YouTube mention but no explicit name/URL → build "${fullName} <niche or topic>" so we can find the right channel.
   - else (no channel at all) → null.
5. If you are unsure whether the person has a channel, set hasChannel:false and ALL string fields to null.

Respond with JSON ONLY. No markdown, no backticks, no commentary.`;
}

// Pure parse of Sonnet's text output → typed extraction. Exported so the
// parsing/contract can be tested without hitting the API. Defensive: strips
// markdown fences, and any parse failure (or hasChannel !== true) collapses to
// the EMPTY result rather than throwing.
export function parseSonnetExtraction(rawText: string): YoutubeExtraction {
  const cleaned = rawText.replace(/```json\s*|```\s*/g, '').trim();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    console.error(
      '[Sonnet] Failed to parse extraction response:',
      cleaned.slice(0, 200),
    );
    return { ...EMPTY };
  }
  // Anti-hallucination contract: only a model-asserted channel proceeds.
  if (parsed.hasChannel !== true) return { ...EMPTY };
  return {
    hasChannel: true,
    channelName: coerceString(parsed.channelName),
    channelUrl: coerceString(parsed.channelUrl),
    niche: coerceString(parsed.niche),
    sizeHints: coerceString(parsed.sizeHints),
    searchQuery: coerceString(parsed.searchQuery),
  };
}

export async function extractYoutubeFromLinkedin(
  profile: LinkedInProfile,
): Promise<YoutubeExtraction> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || apiKey === 'placeholder_change_me') {
    throw new Error('ANTHROPIC_API_KEY not configured');
  }

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: SONNET_MODEL,
      max_tokens: 600,
      messages: [{ role: 'user', content: buildPrompt(profile) }],
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Claude API error: ${response.status} ${error}`);
  }

  const data = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = (Array.isArray(data.content) ? data.content : [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('');
  return parseSonnetExtraction(text);
}
