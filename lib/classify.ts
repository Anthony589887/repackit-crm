import {
  updateLeadIcp,
  updateLeadNicheClassification,
  type Lead,
} from './db';
import { assignIcp, type Icp } from './icp';

export function isClaudeConfigured(): boolean {
  const k = process.env.ANTHROPIC_API_KEY;
  return !!k && k !== 'placeholder_change_me';
}

export interface ClassifyResult {
  icp: Icp | null;
  niche: string;
  sub_niche: string | null;
  confidence: 'high' | 'medium' | 'low';
  reasoning: string;
}

export async function classifyWithClaude(lead: {
  channel_name: string;
  description: string;
  subscribers: number;
  niche: string;
  video_titles?: string[];
}): Promise<ClassifyResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || apiKey === 'placeholder_change_me') {
    throw new Error('ANTHROPIC_API_KEY not configured');
  }

  const prompt = `You are classifying a YouTube creator for a SaaS outreach CRM.

CHANNEL: ${lead.channel_name}
SUBSCRIBERS: ${lead.subscribers.toLocaleString()}
CURRENT NICHE: ${lead.niche}
DESCRIPTION: ${lead.description || 'N/A'}
${lead.video_titles ? `RECENT VIDEO TITLES:\n${lead.video_titles.map((t, i) => `${i + 1}. ${t}`).join('\n')}` : ''}

Classify this creator into ONE of these ICPs:

ICP1 "Entrepreneur Creators" (5K-50K subs):
- They SELL something: courses, coaching, consulting, SaaS, templates, digital products, community
- YouTube is their ACQUISITION channel for a business
- Keywords in their content: "how to start", "make money", "build your", "my program", "free training", "book a call"

ICP2 "Established Creators" (100K+ subs):
- Full-time YouTubers with large audiences
- Revenue from adsense, sponsorships, merchandise
- Professional production quality, often have a team

ICP3 "Mid-Tier Generalists" (1K-20K subs):
- Solo creators growing their channel
- Niches: education, tech, productivity, gaming, fitness, music, cooking, etc.
- Still experimenting, improving their craft

Rules:
- Subscriber count is a STRONG signal but not absolute. A 30K sub channel selling courses = ICP1, not ICP3.
- If the description mentions selling a product/service, it's likely ICP1 regardless of sub count.
- If subs > 100K and they don't sell anything specific, it's ICP2.
- If nothing matches clearly, return null.

Also classify their NICHE (pick the most specific one) and SUB-NICHE.

Respond in JSON ONLY, no markdown, no backticks:
{"icp":"icp1","niche":"online-business","sub_niche":"course-creation","confidence":"high","reasoning":"Sells online courses, mentions 'free training' and 'enroll now' in description"}`;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 300,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Claude API error: ${response.status} ${error}`);
  }

  const data = (await response.json()) as {
    content: Array<{ type: string; text?: string }>;
  };

  const text = data.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('');

  const cleaned = text.replace(/```json\s*|```\s*/g, '').trim();

  try {
    const result = JSON.parse(cleaned) as {
      icp?: string;
      niche?: string;
      sub_niche?: string;
      confidence?: string;
      reasoning?: string;
    };
    const icp =
      result.icp === 'icp1' || result.icp === 'icp2' || result.icp === 'icp3'
        ? (result.icp as Icp)
        : null;
    return {
      icp,
      niche: result.niche || lead.niche,
      sub_niche: result.sub_niche || null,
      confidence:
        (result.confidence as 'high' | 'medium' | 'low' | undefined) || 'low',
      reasoning: result.reasoning || '',
    };
  } catch {
    console.error('[Claude] Failed to parse response:', cleaned);
    return {
      icp: null,
      niche: lead.niche,
      sub_niche: null,
      confidence: 'low',
      reasoning: 'Failed to parse Claude response',
    };
  }
}

export interface ClassifyBatchStats {
  processed: number;
  classified: number;
  byIcp: Record<string, number>;
  errors: number;
  details: Array<{
    channel_name: string;
    icp: Icp | null;
    niche: string;
    sub_niche: string | null;
    confidence: string;
  }>;
}

export async function classifyBatch(leads: Lead[]): Promise<ClassifyBatchStats> {
  const stats: ClassifyBatchStats = {
    processed: 0,
    classified: 0,
    byIcp: {},
    errors: 0,
    details: [],
  };

  for (const lead of leads) {
    stats.processed++;
    try {
      const result = await classifyWithClaude({
        channel_name: lead.channel_name,
        description: lead.description_preview || '',
        subscribers: lead.subscribers,
        niche: lead.niche,
      });

      if (result.icp) {
        await updateLeadIcp(lead.id, result.icp);
        if (result.niche !== lead.niche || result.sub_niche) {
          await updateLeadNicheClassification(
            lead.id,
            result.niche,
            result.sub_niche,
          );
        }
        stats.classified++;
        stats.byIcp[result.icp] = (stats.byIcp[result.icp] ?? 0) + 1;
      }

      stats.details.push({
        channel_name: lead.channel_name,
        icp: result.icp,
        niche: result.niche,
        sub_niche: result.sub_niche,
        confidence: result.confidence,
      });

      await new Promise((r) => setTimeout(r, 200));
    } catch (error) {
      console.error(
        `[Claude] Error classifying ${lead.channel_name}:`,
        error,
      );
      stats.errors++;
    }
  }

  return stats;
}

/**
 * Wrapper: use Claude if configured, fallback to heuristics.
 */
export function smartClassify(
  subscribers: number,
  niche: string,
  description: string,
): Icp | null {
  // Note: async Claude-based smart classify would be a different function.
  // Keeping this sync wrapper for callers that can't await.
  return assignIcp(subscribers, niche, description);
}
