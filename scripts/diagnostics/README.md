# scripts/diagnostics

One-off, read-only helper scripts used during development. None of them
mutate the DB. Safe to delete at any point without affecting production code.

- `diagnose-fr-niches.ts`  : Audit niches FR/EN avant Chantier 2.5
- `pilot-report.ts`        : Rapport scrape pilote rentiers-immobilier-fr
- `activity-breakdown.ts`  : Distribution activity_status × target_market
- `check-flavien.ts`       : Vérif ponctuelle lead #254

Run with `tsx scripts/diagnostics/<name>.ts` (loads `.env.local` on its own).

## Migrations rollback policy

- Migrations 001, 002, 003 : rollback symétrique disponible
  (`npm run migrate:NNN:rollback`)
- Migration 004 (flag inactive) : ONE-SHOT, pas de rollback symétrique.
  En cas de besoin de revert, restaurer depuis le backup automatique
  créé avant l'exécution (ex : `data/backups/leads-20260419-190503.json`).
- Migration 005 (cleanup notes + seeds) : ONE-SHOT, pas de rollback
  symétrique. Backup écrit avant l'UPDATE (ex :
  `data/backups/leads-20260419-191215.json`).
