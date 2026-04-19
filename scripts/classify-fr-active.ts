// Classify FR-active leads via Claude Haiku (ICP + sub_niche re-evaluation).
// Scope: target_market='fr' + outreach_status active.
//
// Differs from the stock CLI classify path in three ways:
//   1. FR-scoped. The stock CLI uses getUnclassifiedLeads (icp IS NULL) or
//      getLeads({}) + ORDER BY subs DESC, neither of which would pick our
//      FR actifs (they all have icp='icp1' forced by the scrape category).
//   2. Preserves our FR-native niche string (e.g. 'immobilier', 'finance',
//      'sante-bien-etre'). Haiku may return an english label — we ignore it.
//      Only sub_niche is allowed to be updated from Haiku output (per spec).
//   3. Records before/after ICP + reasoning in an in-memory log so the final
//      report can flag reclassifications + low-confidence cases.
//
// Cost: ~$0.0005-0.001 per call (Haiku 4.5, ~375 input tokens + ~30 output
// tokens per lead). For 80 leads: ~$0.04-0.08.
//
// Usage: tsx scripts/classify-fr-active.ts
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

// Narrow row shape we actually read for classify — avoids relying on rowToLead
// (private) or a type-unsafe cast to Lead.
interface ClassifyRow {
  id: number;
  channel_name: string;
  description_preview: string | null;
  subscribers: number;
  niche: string;
  sub_niche: string | null;
  icp: Icp | null;
}

interface TraceEntry {
  id: number;
  channel_name: string;
  subscribers: number;
  niche: string;
  sub_niche_before: string | null;
  icp_before: Icp | null;
  icp_after: Icp | null;
  sub_niche_after: string | null;
  niche_reported: string; // what Haiku said for niche (we don't store it)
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
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      ORDER BY subscribers DESC`,
  );
  const leads: ClassifyRow[] = scopeRes.rows.map((r) => ({
    id: Number(r.id),
    channel_name: String(r.channel_name),
    description_preview:
      r.description_preview === null ? null : String(r.description_preview),
    subscribers: Number(r.subscribers ?? 0),
    niche: String(r.niche),
    sub_niche: r.sub_niche === null ? null : String(r.sub_niche),
    icp:
      r.icp === null || r.icp === undefined
        ? null
        : (String(r.icp) as Icp),
  }));
  console.log(`Scope: ${leads.length} FR-active leads to re-classify via Haiku`);
  console.log('');
  if (leads.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  // ---- Backup ----
  console.log('Backup via scripts/backup-turso.ts ...');
  const backup = await runBackup();
  console.log(`  OK: ${backup.path} (${backup.leadsCount} leads)`);
  console.log('');

  // ---- Classify loop ----
  const traces: TraceEntry[] = [];
  let icpChanges = 0;
  let subChanges = 0;
  let errors = 0;

  console.log('=== Classify loop (200ms between calls) ===');
  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const tag = `[${String(i + 1).padStart(2)}/${leads.length}] #${String(lead.id).padEnd(5)} ${String(lead.channel_name).padEnd(32).slice(0, 32)}`;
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

      const entry: TraceEntry = {
        id: lead.id,
        channel_name: lead.channel_name,
        subscribers: lead.subscribers,
        niche: lead.niche,
        sub_niche_before: lead.sub_niche ?? null,
        icp_before: lead.icp ?? null,
        icp_after: result.icp,
        sub_niche_after: result.sub_niche ?? lead.sub_niche ?? null,
        niche_reported: result.niche,
        confidence: result.confidence,
        reasoning: result.reasoning,
      };
      traces.push(entry);

      // Persist: ICP (if Haiku gave one) + sub_niche if different.
      // CRITICAL: preserve our FR-native niche string. Haiku often returns an
      // english label — we ignore it here.
      if (result.icp && result.icp !== lead.icp) icpChanges++;
      if (result.sub_niche && result.sub_niche !== lead.sub_niche) subChanges++;

      if (result.icp) {
        // Update ICP only.
        await db.execute({
          sql: `UPDATE leads SET icp = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
          args: [result.icp, lead.id],
        });
      }
      if (result.sub_niche && result.sub_niche !== lead.sub_niche) {
        // Update sub_niche only (keep FR niche intact).
        await db.execute({
          sql: `UPDATE leads SET sub_niche = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
          args: [result.sub_niche, lead.id],
        });
      }

      const icpArrow =
        entry.icp_before === entry.icp_after
          ? `${entry.icp_before ?? 'null'}`
          : `${entry.icp_before ?? 'null'} -> ${entry.icp_after ?? 'null'}`;
      const subArrow =
        entry.sub_niche_before === entry.sub_niche_after
          ? `sub=${entry.sub_niche_before ?? 'null'}`
          : `sub: ${entry.sub_niche_before ?? 'null'} -> ${entry.sub_niche_after ?? 'null'}`;
      console.log(
        `${tag} ${subsLabel.padStart(7)}  icp=${icpArrow.padEnd(18)} ${subArrow.padEnd(55)}  conf=${entry.confidence}`,
      );
      if (entry.reasoning) {
        // Log reasoning on next line, clipped.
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
        sub_niche_before: lead.sub_niche ?? null,
        icp_before: lead.icp ?? null,
        icp_after: null,
        sub_niche_after: lead.sub_niche ?? null,
        niche_reported: '',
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
  console.log(`  processed       : ${traces.length}`);
  console.log(`  icp changes     : ${icpChanges}`);
  console.log(`  sub_niche changes : ${subChanges}`);
  console.log(`  errors          : ${errors}`);

  // ---- Distribution ICP ----
  console.log('');
  console.log('=== Final FR-active ICP distribution ===');
  const icpDist = await db.execute(
    `SELECT COALESCE(icp,'(null)') as i, COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY i ORDER BY i`,
  );
  for (const r of icpDist.rows) {
    console.log(`  ${String(r.i).padEnd(12)} ${r.c}`);
  }

  // ---- Reclassifications (icp_before != icp_after) ----
  const reclass = traces.filter(
    (t) => t.icp_after !== null && t.icp_before !== t.icp_after,
  );
  console.log('');
  console.log(`=== Reclassifications (${reclass.length}) ===`);
  for (const t of reclass) {
    console.log(
      `  #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(34)} ${t.icp_before ?? 'null'} -> ${t.icp_after ?? 'null'}  (conf=${t.confidence})`,
    );
  }

  // ---- Flags : icp3 + low confidence ----
  const flaggedIcp3 = traces.filter((t) => t.icp_after === 'icp3');
  const flaggedLow = traces.filter(
    (t) => t.confidence === 'low' && t.icp_after !== null,
  );
  console.log('');
  console.log(`=== Flagged: reclassified to ICP3 (${flaggedIcp3.length}) ===`);
  for (const t of flaggedIcp3) {
    console.log(
      `  #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(34)} niche=${t.niche}  conf=${t.confidence}`,
    );
    if (t.reasoning) {
      const r = t.reasoning.replace(/\s+/g, ' ').trim();
      console.log(`     reasoning: "${r.slice(0, 130)}"`);
    }
  }
  console.log('');
  console.log(`=== Flagged: low-confidence (${flaggedLow.length}) ===`);
  for (const t of flaggedLow) {
    console.log(
      `  #${String(t.id).padEnd(5)} ${String(t.channel_name).padEnd(34)} icp=${t.icp_after}  niche=${t.niche}`,
    );
    if (t.reasoning) {
      const r = t.reasoning.replace(/\s+/g, ' ').trim();
      console.log(`     reasoning: "${r.slice(0, 130)}"`);
    }
  }

  // ---- Niche / sub_niche distribution ----
  console.log('');
  console.log('=== FR-active niche × sub_niche distribution ===');
  const niches = await db.execute(
    `SELECT niche, COALESCE(sub_niche,'(null)') as sub_niche, COUNT(*) as c
       FROM leads
      WHERE target_market='fr'
        AND (outreach_status IS NULL OR outreach_status NOT IN ('dead','inactive','converted'))
      GROUP BY niche, sub_niche
      ORDER BY niche, c DESC`,
  );
  let lastNiche = '';
  for (const r of niches.rows) {
    const niche = String(r.niche);
    const sub = String(r.sub_niche);
    if (niche !== lastNiche) {
      if (lastNiche !== '') console.log('');
      console.log(`  [${niche}]`);
      lastNiche = niche;
    }
    console.log(`    ${sub.padEnd(32)} ${r.c}`);
  }

  // ---- Cost ----
  console.log('');
  console.log('=== Anthropic cost estimate ===');
  const calls = traces.length - errors;
  // Haiku 4.5 rough pricing (as of 2025 public rates):
  //   input  : ~$1.00 / MTok
  //   output : ~$5.00 / MTok
  // Our prompt is ~700-800 chars fixed + ~300 chars lead-specific ≈ 300 tokens in.
  // Output JSON ≈ 100-120 chars ≈ 40 tokens out.
  const inTok = calls * 300;
  const outTok = calls * 40;
  const cost = (inTok / 1_000_000) * 1.0 + (outTok / 1_000_000) * 5.0;
  console.log(`  calls             : ${calls}`);
  console.log(`  estimated input   : ~${inTok} tokens`);
  console.log(`  estimated output  : ~${outTok} tokens`);
  console.log(`  estimated cost    : ~$${cost.toFixed(4)} (Haiku 4.5 rates)`);

  console.log('');
  console.log(`Backup snapshot: ${backup.path}`);
}

main().catch((err) => {
  console.error(`Classify FAILED: ${(err as Error).message}`);
  process.exit(1);
});
