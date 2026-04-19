// Classify the 65 V3-rescrape leads via Claude Haiku.
// Adapted from scripts/classify-fr-active.ts with three differences:
//   1. Scope filtered to target_market='fr' AND sub_niche='v3-rescrape'.
//   2. Auto soft-delete leads Haiku reclassifies to icp3 (or icp=null).
//   3. Flag (don't touch) leads with confidence='low' OR niche-divergence.
//
// Niche handling: we KEEP the FR-native niche column untouched (Haiku often
// returns english labels like "real-estate-investing" which would pollute
// the FR taxonomy). Haiku's niche string is only used as a signal for
// divergence flagging. sub_niche IS allowed to be overridden by Haiku, same
// policy as classify-fr-active.ts.
//
// Backup first. Final reports printed at the end.
import fs from 'node:fs';
import path from 'node:path';

(function loadEnv() {
  const file = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(file)) return;
  const env = fs.readFileSync(file, 'utf8');
  for (const line of env.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
})();

import { runBackup } from './backup-turso';
import { db } from '../lib/db';
import { isClaudeConfigured, classifyWithClaude } from '../lib/classify';
import type { Icp } from '../lib/icp';

interface Row {
  id: number;
  channel_name: string;
  description_preview: string | null;
  subscribers: number;
  niche: string;
  sub_niche: string | null;
  icp: Icp | null;
}

// Per FR-native niche, keywords we expect to see in Haiku's niche label for
// the classification to be considered "coherent". A Haiku niche that matches
// none of these keywords for the lead's FR niche flags a niche-divergence.
const NICHE_MATCH_KEYWORDS: Record<string, string[]> = {
  immobilier: [
    'real-estate', 'real estate', 'rental', 'property', 'lmnp', 'locatif',
    'immo', 'airbnb', 'landlord', 'foncier',
  ],
  finance: [
    'finance', 'investing', 'investment', 'trading', 'crypto', 'bourse',
    'wealth', 'patrimoine', 'broker', 'etf', 'stock', 'portfolio', 'forex',
  ],
  coaching: [
    'coaching', 'coach', 'mentor', 'personal-dev', 'transform', 'mindset',
  ],
  ecommerce: [
    'ecommerce', 'e-commerce', 'amazon', 'shopify', 'dropshipping', 'fba',
    'print-on-demand', 'private-label', 'retail', 'seller',
  ],
  marketing: [
    'marketing', 'seo', 'copywrit', 'growth', 'smma', 'agency',
    'digital-marketing', 'ads', 'acquisition', 'social-media',
  ],
  consulting: [
    'consulting', 'consultant', 'advisor', 'expert', 'strategy', 'b2b',
    'branding',
  ],
  'sante-bien-etre': [
    'health', 'fitness', 'nutrition', 'wellness', 'naturopath', 'therapy',
    'bien-etre', 'sport', 'spirituality', 'holistic',
  ],
  formation: [
    'education', 'course', 'formation', 'teaching', 'learning', 'academy',
    'training', 'tutor',
  ],
  saas: [
    'saas', 'startup', 'tech', 'software', 'no-code', 'nocode', 'ai',
    'artificial-intelligence', 'founder', 'indie', 'programming',
  ],
  freelance: [
    'freelance', 'independent', 'solopreneur', 'auto-entrepreneur',
    'independant',
  ],
};

function isNicheCoherent(frNiche: string, haikuNiche: string): boolean {
  const haiku = haikuNiche.toLowerCase();
  const keywords = NICHE_MATCH_KEYWORDS[frNiche] ?? [];
  for (const kw of keywords) {
    if (haiku.includes(kw.toLowerCase())) return true;
  }
  // Exact match (either side)
  if (haiku === frNiche) return true;
  return false;
}

interface Trace {
  id: number;
  channel_name: string;
  subscribers: number;
  niche: string;
  sub_niche_before: string | null;
  icp_before: Icp | null;
  icp_after: Icp | null;
  sub_niche_after: string | null;
  haiku_niche: string;
  confidence: string;
  reasoning: string;
  error?: string;
}

async function main() {
  if (!isClaudeConfigured()) {
    console.error('ANTHROPIC_API_KEY missing — aborting.');
    process.exit(1);
  }

  // ---- Scope ----
  const scopeRes = await db.execute(
    `SELECT id, channel_name, description_preview, subscribers, niche, sub_niche, icp
       FROM leads
      WHERE target_market='fr'
        AND sub_niche='v3-rescrape'
      ORDER BY subscribers DESC`,
  );
  const leads: Row[] = scopeRes.rows.map((r) => ({
    id: Number(r.id),
    channel_name: String(r.channel_name),
    description_preview:
      r.description_preview === null ? null : String(r.description_preview),
    subscribers: Number(r.subscribers ?? 0),
    niche: String(r.niche),
    sub_niche: r.sub_niche === null ? null : String(r.sub_niche),
    icp:
      r.icp === null || r.icp === undefined ? null : (String(r.icp) as Icp),
  }));
  console.log(`Scope: ${leads.length} V3-rescrape leads to classify via Haiku`);
  if (leads.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  // ---- Backup ----
  console.log('\nBackup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);

  // ---- Classify loop ----
  const traces: Trace[] = [];
  let icpChanges = 0;
  let subNicheChanges = 0;
  let errors = 0;

  console.log('\n=== Classify loop (200ms between calls) ===');
  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const tag = `[${String(i + 1).padStart(2)}/${leads.length}] #${String(lead.id).padEnd(5)} ${String(lead.channel_name).padEnd(30).slice(0, 30)}`;
    const subsLabel =
      lead.subscribers >= 1000
        ? `${(lead.subscribers / 1000).toFixed(1)}K`
        : String(lead.subscribers);
    try {
      const result = await classifyWithClaude({
        channel_name: lead.channel_name,
        description: lead.description_preview ?? '',
        subscribers: lead.subscribers,
        niche: lead.niche,
      });
      const entry: Trace = {
        id: lead.id,
        channel_name: lead.channel_name,
        subscribers: lead.subscribers,
        niche: lead.niche,
        sub_niche_before: lead.sub_niche,
        icp_before: lead.icp,
        icp_after: result.icp,
        sub_niche_after: result.sub_niche ?? lead.sub_niche ?? null,
        haiku_niche: result.niche,
        confidence: result.confidence,
        reasoning: result.reasoning,
      };
      traces.push(entry);

      if (result.icp && result.icp !== lead.icp) icpChanges++;
      if (result.sub_niche && result.sub_niche !== lead.sub_niche) subNicheChanges++;

      // Persist ICP
      if (result.icp) {
        await db.execute({
          sql: `UPDATE leads SET icp = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
          args: [result.icp, lead.id],
        });
      }
      // Persist sub_niche only (keep FR niche intact)
      if (result.sub_niche && result.sub_niche !== lead.sub_niche) {
        await db.execute({
          sql: `UPDATE leads SET sub_niche = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
          args: [result.sub_niche, lead.id],
        });
      }

      const icpArrow =
        entry.icp_before === entry.icp_after
          ? `${entry.icp_before ?? 'null'}`
          : `${entry.icp_before ?? 'null'} -> ${entry.icp_after ?? 'null'}`;
      const nicheTag = isNicheCoherent(lead.niche, result.niche)
        ? ''
        : ` niche-div(haiku="${result.niche}")`;
      console.log(
        `${tag} ${subsLabel.padStart(7)}  icp=${icpArrow.padEnd(18)} sub="${entry.sub_niche_after ?? 'null'}"  conf=${entry.confidence}${nicheTag}`,
      );
      if (entry.reasoning) {
        const r = entry.reasoning.replace(/\s+/g, ' ').trim();
        console.log(`       reasoning: "${r.slice(0, 130)}${r.length > 130 ? '…' : ''}"`);
      }
    } catch (err) {
      errors++;
      traces.push({
        id: lead.id,
        channel_name: lead.channel_name,
        subscribers: lead.subscribers,
        niche: lead.niche,
        sub_niche_before: lead.sub_niche,
        icp_before: lead.icp,
        icp_after: null,
        sub_niche_after: lead.sub_niche,
        haiku_niche: '',
        confidence: 'error',
        reasoning: '',
        error: (err as Error).message,
      });
      console.log(`${tag}  ERROR ${(err as Error).message}`);
    }
    if (i < leads.length - 1) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  console.log('');
  console.log('=== Loop summary ===');
  console.log(`  processed          : ${traces.length}`);
  console.log(`  icp changes        : ${icpChanges}`);
  console.log(`  sub_niche changes  : ${subNicheChanges}`);
  console.log(`  errors             : ${errors}`);

  // ---- Auto soft-delete ICP3 (or null ICP) ----
  console.log('');
  console.log('=== Auto soft-delete: ICP3 / icp=null reclass ===');
  const outOfScope = traces.filter(
    (t) =>
      (t.icp_after === 'icp3' || t.icp_after === null) &&
      t.confidence !== 'error',
  );
  const tag =
    'Classify V3: reclassé ICP3 par Haiku (créateur passion/éducation, pas de business à packager). Auto-deleted.';
  const tagNull =
    'Classify V3: icp=null (pas assez de signaux business). Auto-deleted.';

  for (const t of outOfScope) {
    const note = t.icp_after === 'icp3' ? tag : tagNull;
    await db.execute({
      sql: `UPDATE leads
               SET outreach_status = 'dead',
                   notes = CASE
                             WHEN notes IS NULL OR notes = ''
                               THEN ?
                             ELSE notes || ' | ' || ?
                           END,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`,
      args: [note, note, t.id],
    });
  }
  console.log(`  auto-deleted : ${outOfScope.length} leads`);
  for (const t of outOfScope) {
    console.log(
      `    #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(38)} icp_after=${t.icp_after ?? 'null'}  conf=${t.confidence}`,
    );
    if (t.reasoning) {
      const r = t.reasoning.replace(/\s+/g, ' ').trim();
      console.log(`       reasoning: "${r.slice(0, 130)}"`);
    }
  }

  // ---- Flag (no delete): low-confidence OR niche divergence ----
  const lowConf = traces.filter(
    (t) => t.confidence === 'low' && !outOfScope.includes(t) && !t.error,
  );
  const nicheDiverged = traces.filter(
    (t) =>
      t.icp_after === 'icp1' &&
      t.haiku_niche &&
      !isNicheCoherent(t.niche, t.haiku_niche),
  );

  console.log('');
  console.log(`=== Flagged (NOT deleted): low-confidence (${lowConf.length}) ===`);
  for (const t of lowConf) {
    console.log(
      `  #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(38)} icp=${t.icp_after}  niche=${t.niche}`,
    );
    if (t.reasoning) {
      const r = t.reasoning.replace(/\s+/g, ' ').trim();
      console.log(`     reasoning: "${r.slice(0, 130)}"`);
    }
  }

  console.log('');
  console.log(`=== Flagged (NOT deleted): niche divergence (${nicheDiverged.length}) ===`);
  for (const t of nicheDiverged) {
    console.log(
      `  #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(38)} FR niche=${t.niche.padEnd(18)} Haiku niche="${t.haiku_niche}"`,
    );
    if (t.reasoning) {
      const r = t.reasoning.replace(/\s+/g, ' ').trim();
      console.log(`     reasoning: "${r.slice(0, 130)}"`);
    }
  }

  // ---- Reports ----
  console.log('');
  console.log('=== 1. Final ICP distribution of the 65 V3 ===');
  const icpDist = await db.execute(
    `SELECT COALESCE(icp,'(null)') as icp,
            COUNT(*) as c
       FROM leads
      WHERE target_market='fr' AND sub_niche='v3-rescrape'
      GROUP BY icp ORDER BY icp`,
  );
  for (const r of icpDist.rows) {
    console.log(`  ${String(r.icp).padEnd(10)} ${r.c}`);
  }

  console.log('\n=== 2. FR ICP1 actifs — niche distribution FINALE ===');
  const niches = await db.execute(
    `SELECT niche, COUNT(*) as c
       FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY c DESC`,
  );
  for (const r of niches.rows) {
    console.log(`  ${String(r.niche).padEnd(20)} ${r.c}`);
  }

  console.log('\n=== 3. Pool IG total FR ICP1 actifs FINAL ===');
  const pool = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
        AND instagram_handle IS NOT NULL`,
  );
  const total = await db.execute(
    `SELECT COUNT(*) as c FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))`,
  );
  console.log(`  FR ICP1 actifs total : ${total.rows[0]?.c}`);
  console.log(`  with_ig              : ${pool.rows[0]?.c}`);

  console.log('\n=== 4. IG coverage by niche (FINAL) ===');
  const cov = await db.execute(
    `SELECT niche, COUNT(*) as total,
            SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as with_ig,
            ROUND(100.0 * SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) / COUNT(*), 0) as pct
       FROM leads
      WHERE target_market='fr' AND icp='icp1'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche ORDER BY with_ig DESC`,
  );
  console.log(`  ${'niche'.padEnd(18)} ${'total'.padStart(6)} ${'with_ig'.padStart(8)} ${'pct'.padStart(5)}`);
  for (const r of cov.rows) {
    console.log(
      `  ${String(r.niche).padEnd(18)} ${String(r.total).padStart(6)} ${String(r.with_ig).padStart(8)} ${String(r.pct).padStart(4)}%`,
    );
  }

  // ---- Cost ----
  console.log('');
  console.log('=== Anthropic cost estimate ===');
  const calls = traces.filter((t) => !t.error).length;
  const inTok = calls * 300;
  const outTok = calls * 40;
  const cost = (inTok / 1_000_000) * 1.0 + (outTok / 1_000_000) * 5.0;
  console.log(`  calls           : ${calls}`);
  console.log(`  estimated cost  : ~$${cost.toFixed(4)} (Haiku 4.5 rates)`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`FAILED: ${(err as Error).message}`);
  process.exit(1);
});
