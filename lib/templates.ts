import type { Lead } from "./db";
import type { Language } from "./markets";

export interface MessageTemplate {
  id: string;
  name: string;
  icp: "icp1" | "icp2" | "icp3" | "all";
  channel: "instagram" | "email";
  // Lead language the template targets. Templates are filtered by this at
  // selection time (a lead with language='fr' will only be offered fr
  // templates).
  language: Language;
  subject?: string;
  body: string;
}

function formatSubs(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export const templates: MessageTemplate[] = [
  // === ICP1 — Entrepreneur Creators (Instagram DM) ===
  {
    id: "icp1_ig_v1",
    name: "ICP1 — IG — Direct value",
    icp: "icp1",
    channel: "instagram",
    language: "en",
    body: `Hey {{first_name}} 👋

I checked out your channel — really solid content on {{niche}}.

Quick question: have you ever tested different title/thumbnail combos before publishing? I built a tool that scores your packaging and suggests improvements before you hit publish.

Could save you a lot of the guesswork. Happy to give you a free scan if you're curious: {{scanner_url}}

No pressure either way 🙏`,
  },
  {
    id: "icp1_ig_v2",
    name: "ICP1 — IG — Pain point",
    icp: "icp1",
    channel: "instagram",
    language: "en",
    body: `Hey {{first_name}} — I was looking at creators in the {{niche}} space and noticed your channel.

With {{subscribers}} subs, I'm guessing you've had videos that deserved way more views than they got. Usually it's the packaging, not the content.

I built something that diagnoses exactly what's off in your title + thumbnail combo. Want me to run a free scan on one of your recent videos?`,
  },

  // === ICP1 — Entrepreneur Creators (Email) ===
  {
    id: "icp1_email_v1",
    name: "ICP1 — Email — Professional",
    icp: "icp1",
    channel: "email",
    language: "en",
    subject: "Quick packaging audit for {{channel_name}}",
    body: `Hi {{first_name}},

I came across {{channel_name}} and really enjoyed your content on {{niche}}.

I'm building RepackIt — a tool that scores YouTube packaging (title + thumbnail) before you publish. Think of it as a pre-flight check for your videos.

I ran a quick look at your recent uploads, and I think there's some easy wins on the packaging side that could boost your CTR.

Would you be open to a free scan? Takes 30 seconds: {{scanner_url}}

Either way, keep up the great work.

Best,
Serge`,
  },

  // === ICP3 — Mid-Tier Generalists (Instagram DM) ===
  {
    id: "icp3_ig_v1",
    name: "ICP3 — IG — Growth angle",
    icp: "icp3",
    channel: "instagram",
    language: "en",
    body: `Hey {{first_name}} 👋

Been checking out your channel — good stuff on {{niche}}.

Curious: do you ever feel like some videos should've done better? In most cases it's not the content — it's the title + thumbnail not working together.

I built a free tool that scores this for you: {{scanner_url}}

Might help you spot what to fix 🎯`,
  },

  // === ICP2 — Established Creators (Email) ===
  {
    id: "icp2_email_v1",
    name: "ICP2 — Email — Ops angle",
    icp: "icp2",
    channel: "email",
    language: "en",
    subject: "Packaging ops for {{channel_name}}",
    body: `Hi {{first_name}},

At {{subscribers}} subscribers, every video is high-stakes. I'm building RepackIt — a pre-publish scoring system for YouTube packaging (title + thumbnail alignment).

Think of it as a creative brief layer that sits between your team's brainstorm and the publish button. Not replacing anyone — just adding a fast diagnostic.

Would love to show you a scan of one of your recent videos if you're open to it.

Best,
Serge`,
  },

  // === Follow-up (all ICPs) ===
  {
    id: "followup_ig_v1",
    name: "Follow-up — IG — Gentle",
    icp: "all",
    channel: "instagram",
    language: "en",
    body: `Hey {{first_name}} — just following up on my last message. No worries if it's not for you, just didn't want it to get buried in your DMs 🙏

The free scan is still available if you want to try it: {{scanner_url}}`,
  },
  {
    id: "followup_email_v1",
    name: "Follow-up — Email — Short",
    icp: "all",
    channel: "email",
    language: "en",
    subject: "Re: Quick packaging audit for {{channel_name}}",
    body: `Hi {{first_name}},

Just bumping this in case it got buried. Happy to run a free packaging scan for {{channel_name}} — takes 30 seconds.

{{scanner_url}}

No pressure either way.

Serge`,
  },
];

/**
 * Build a tracked scanner URL with UTM params so clicks from outreach
 * can be attributed back to a specific lead / ICP / channel.
 */
export function buildScannerUrl(
  lead: Lead,
  channel: "instagram" | "email" | "linkedin",
): string {
  const params = new URLSearchParams({
    utm_source: "outreach",
    utm_medium: channel === "instagram" ? "instagram_dm" : channel,
    utm_campaign: lead.icp || "unclassified",
    utm_content: String(lead.id),
  });
  return `https://app.repackit.io?${params.toString()}`;
}

export function fillTemplate(
  template: MessageTemplate,
  lead: Lead,
  channel: "instagram" | "email" | "linkedin" = "instagram",
): { subject?: string; body: string } {
  const scannerUrl = buildScannerUrl(lead, channel);
  const vars: Record<string, string> = {
    "{{channel_name}}": lead.channel_name,
    "{{first_name}}": lead.channel_name.split(/[\s_\-]/)[0] || lead.channel_name,
    "{{niche}}": lead.niche || "your niche",
    "{{subscribers}}": formatSubs(lead.subscribers),
    "{{scanner_url}}": scannerUrl,
  };

  let body = template.body;
  let subject = template.subject;

  for (const [key, value] of Object.entries(vars)) {
    body = body.split(key).join(value);
    if (subject) subject = subject.split(key).join(value);
  }

  return { subject, body };
}

// Templates for a given lead. Filters by channel, ICP (or 'all'), and lead
// language. A FR lead will only see FR templates — if none exist yet the
// caller is expected to show an empty-state message.
export function getTemplatesFor(
  icp: "icp1" | "icp2" | "icp3" | null | undefined,
  channel: "instagram" | "email",
  language: Language,
): MessageTemplate[] {
  return templates.filter(
    (t) =>
      t.channel === channel &&
      t.language === language &&
      (t.icp === "all" || t.icp === icp),
  );
}
