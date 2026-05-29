"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { parseWaalaxyCsv, type WaalaxyRow } from "@/lib/linkedin/csv";
import {
  startLinkedinImport,
  getLinkedinRunStatus,
  enrichLinkedinChunk,
} from "@/app/actions";
import type { NoChannelEntry } from "@/lib/linkedin/import";

type Phase = "idle" | "scraping" | "enriching" | "done" | "error";

interface Totals {
  inserted: number;
  needsReview: number;
  alreadyExisted: number;
  errors: number;
  searchListCalls: number;
  noChannel: NoChannelEntry[];
}

const ZERO: Totals = {
  inserted: 0,
  needsReview: 0,
  alreadyExisted: 0,
  errors: 0,
  searchListCalls: 0,
  noChannel: [],
};

const POLL_INTERVAL_MS = 4000;
const MAX_POLLS = 90; // ~6 min — guard so a stuck run can't spin forever

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export default function LinkedinImportClient() {
  const router = useRouter();
  const [rows, setRows] = useState<WaalaxyRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const [totals, setTotals] = useState<Totals>(ZERO);
  const [runId, setRunId] = useState<string | null>(null);
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [submitted, setSubmitted] = useState(0);

  const running = phase === "scraping" || phase === "enriching";

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    file
      .text()
      .then((text) => {
        const parsed = parseWaalaxyCsv(text);
        setRows(parsed);
        setPhase("idle");
        setErrorMsg("");
        setStatusMsg("");
        setTotals(ZERO);
        setProgress({ processed: 0, total: 0 });
        setRunId(null);
        setDatasetId(null);
        setCursor(0);
        setSubmitted(0);
      })
      .catch(() => {
        setErrorMsg("Impossible de lire ce fichier CSV.");
        setRows([]);
      });
  }

  // Enrichment loop — reused by the initial run AND the resume button so a
  // crash mid-enrichment never forces a re-scrape (the dataset is reused).
  async function runEnrichment(dsId: string, startCursor: number, start: Totals) {
    setPhase("enriching");
    let cur = startCursor;
    const acc: Totals = { ...start, noChannel: [...start.noChannel] };
    for (let guard = 0; guard < 5000; guard++) {
      const chunk = await enrichLinkedinChunk(dsId, cur);
      if (chunk.error) {
        setCursor(cur); // keep the resumable position
        setTotals({ ...acc, noChannel: [...acc.noChannel] });
        setErrorMsg(
          `Erreur pendant l'enrichissement (profil ${cur}) : ${chunk.error}. Le scraping est conservé — tu peux reprendre l'enrichissement.`,
        );
        setPhase("error");
        return;
      }
      acc.inserted += chunk.inserted;
      acc.needsReview += chunk.needsReview;
      acc.alreadyExisted += chunk.alreadyExisted;
      acc.errors += chunk.errors;
      acc.searchListCalls += chunk.searchListCalls;
      if (chunk.noChannel.length) acc.noChannel.push(...chunk.noChannel);
      cur = chunk.nextCursor;
      setCursor(cur);
      setTotals({ ...acc, noChannel: [...acc.noChannel] });
      const seen = Math.min(cur, chunk.total);
      setProgress({ processed: seen, total: chunk.total });
      setStatusMsg(`Enrichissement ${seen} / ${chunk.total}…`);
      if (chunk.done) break;
    }
    setPhase("done");
    router.refresh();
  }

  async function handleStart() {
    if (rows.length === 0) return;
    setErrorMsg("");
    setTotals(ZERO);
    setProgress({ processed: 0, total: 0 });
    setCursor(0);
    setPhase("scraping");
    setStatusMsg("Démarrage du scraping LinkedIn…");

    const urls = rows.map((r) => r.linkedinUrl);
    const start = await startLinkedinImport(urls);
    if (start.error || !start.runId || !start.datasetId) {
      setErrorMsg(start.error ?? "Échec du démarrage du scraping.");
      setRunId(start.runId);
      setDatasetId(start.datasetId);
      setPhase("error");
      return;
    }
    setRunId(start.runId);
    setDatasetId(start.datasetId);
    setSubmitted(start.submitted);

    // Poll the Apify run with a hard guard + explicit failure handling.
    let polls = 0;
    for (;;) {
      const st = await getLinkedinRunStatus(start.runId);
      if (st.failed) {
        setErrorMsg(
          `Le scraping Apify a échoué (${st.status}). Vérifie le run sur Apify ou relance depuis le début.`,
        );
        setPhase("error");
        return;
      }
      if (st.ready) break;
      polls++;
      if (polls >= MAX_POLLS) {
        setErrorMsg(
          `Le scraping prend trop de temps (timeout après ~${Math.round(
            (MAX_POLLS * POLL_INTERVAL_MS) / 60000,
          )} min). Le run tourne peut-être encore sur Apify — réessaie « Reprendre l'enrichissement » dans un moment.`,
        );
        setPhase("error");
        return;
      }
      setStatusMsg(`Scraping LinkedIn en cours… (${st.status} · ${polls}/${MAX_POLLS})`);
      await sleep(POLL_INTERVAL_MS);
    }

    await runEnrichment(start.datasetId, 0, ZERO);
  }

  async function handleResume() {
    if (!datasetId) return;
    setErrorMsg("");
    await runEnrichment(datasetId, cursor, totals);
  }

  const highConfidence = Math.max(0, totals.inserted - totals.needsReview);
  const notScraped =
    progress.total > 0 ? Math.max(0, submitted - progress.total) : 0;
  const showSummary =
    phase === "done" ||
    (phase === "error" &&
      (totals.inserted > 0 ||
        totals.alreadyExisted > 0 ||
        totals.noChannel.length > 0));

  return (
    <div className="flex flex-col gap-4">
      {/* Step 1 — upload */}
      <div className="flex flex-col gap-3 rounded-md border border-gray-200 bg-white p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          1. Charger l&apos;export CSV Waalaxy
        </div>
        <input
          type="file"
          accept=".csv"
          onChange={handleFile}
          disabled={running}
          className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white hover:file:bg-gray-800 disabled:opacity-50"
        />
        {fileName && (
          <p className="text-sm text-gray-600">
            {fileName} — <b>{rows.length}</b> profil{rows.length === 1 ? "" : "s"}{" "}
            LinkedIn détecté{rows.length === 1 ? "" : "s"}
          </p>
        )}
        {rows.length > 0 && !running && phase !== "done" && (
          <button
            type="button"
            onClick={handleStart}
            className="w-fit rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
          >
            Lancer l&apos;enrichissement ({rows.length})
          </button>
        )}
      </div>

      {/* Progress */}
      {running && (
        <div className="rounded-md border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <div className="flex items-center gap-2">
            <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-300 border-t-blue-700" />
            <span>{statusMsg}</span>
          </div>
          {phase === "enriching" && progress.total > 0 && (
            <div className="mt-2 h-2 w-full overflow-hidden rounded bg-blue-100">
              <div
                className="h-2 rounded bg-blue-600 transition-all"
                style={{
                  width: `${(progress.processed / progress.total) * 100}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Error + resume */}
      {phase === "error" && (
        <div className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          <div className="font-medium">⚠️ {errorMsg}</div>
          {(runId || datasetId) && (
            <div className="font-mono text-xs text-red-600">
              run: {runId ?? "—"} · dataset: {datasetId ?? "—"}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {datasetId && (
              <button
                type="button"
                onClick={handleResume}
                className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-800"
              >
                Reprendre l&apos;enrichissement
              </button>
            )}
            <button
              type="button"
              onClick={handleStart}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-50"
            >
              Relancer depuis le début
            </button>
          </div>
        </div>
      )}

      {/* Summary — 4 outcome groups, each implying a different action */}
      {showSummary && (
        <div className="flex flex-col gap-3 rounded-md border border-gray-200 bg-white p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Résultat
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <StatCard tone="green" label="Ajoutés (OK)" value={highConfidence} hint="rien à faire" />
            <StatCard tone="amber" label="À vérifier" value={totals.needsReview} hint="valider dans Leads" />
            <StatCard tone="gray" label="Déjà en base" value={totals.alreadyExisted} hint="dédup, ignorés" />
            <StatCard tone="red" label="Sans chaîne" value={totals.noChannel.length} hint="supprimer de Waalaxy" />
            <StatCard tone="orange" label="Non scrapés" value={notScraped} hint="profil privé/erreur — à re-tenter" />
            {totals.errors > 0 && (
              <StatCard tone="red" label="Erreurs" value={totals.errors} hint="échecs d'enrichissement" />
            )}
          </div>
          <p className="text-xs text-gray-500">
            Quota YouTube consommé : {totals.searchListCalls} appel
            {totals.searchListCalls === 1 ? "" : "s"} search.list (~
            {totals.searchListCalls * 100} unités)
          </p>

          {totals.noChannel.length > 0 && (
            <div className="mt-1">
              <div className="text-sm font-semibold text-red-700">
                À supprimer de Waalaxy ({totals.noChannel.length})
              </div>
              <p className="mb-1 text-xs text-gray-500">
                Profils scrapés sans chaîne YouTube exploitable.
              </p>
              <ul className="flex max-h-80 flex-col gap-1 overflow-auto rounded border border-gray-100 p-2">
                {totals.noChannel.map((e, i) => (
                  <li
                    key={`${e.linkedinUrl}-${i}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span className="text-gray-800">
                      {[e.firstName, e.lastName].filter(Boolean).join(" ") ||
                        "(sans nom)"}
                    </span>
                    <a
                      href={e.linkedinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="truncate text-xs text-blue-600 hover:underline"
                    >
                      {e.linkedinUrl}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {notScraped > 0 && (
            <p className="text-xs text-orange-700">
              {notScraped} profil{notScraped === 1 ? "" : "s"} non scrapé
              {notScraped === 1 ? "" : "s"} par Apify (profil privé / erreur) —
              à re-tenter, pas forcément à supprimer de Waalaxy.
            </p>
          )}

          {phase === "done" && (
            <p className="text-xs text-gray-500">
              Leads ajoutés visibles dans{" "}
              <a href="/leads" className="text-blue-600 hover:underline">
                Leads
              </a>{" "}
              (badge « à vérifier » sur les basse-confiance).
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const TONE_CLASS: Record<string, string> = {
  green: "border-green-200 bg-green-50 text-green-900",
  amber: "border-amber-200 bg-amber-50 text-amber-900",
  red: "border-red-200 bg-red-50 text-red-900",
  orange: "border-orange-200 bg-orange-50 text-orange-900",
  gray: "border-gray-200 bg-gray-50 text-gray-700",
};

function StatCard({
  tone,
  label,
  value,
  hint,
}: {
  tone: keyof typeof TONE_CLASS;
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <div className={`rounded-md border p-2 ${TONE_CLASS[tone]}`}>
      <div className="text-lg font-bold tabular-nums">{value}</div>
      <div className="text-xs font-medium">{label}</div>
      <div className="text-[10px] opacity-70">{hint}</div>
    </div>
  );
}
