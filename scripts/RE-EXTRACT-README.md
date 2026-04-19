# Re-extraction script

## Why this exists

Phases 1 and 2 introduced hardened extractors for Instagram handles, emails,
and websites in `lib/extractors/`. Leads scraped before those changes carry
junk values produced by the loose legacy regexes — most visibly Instagram
handles like `ht`, `hts`, `gram`, `ned` extracted from words such as
"right", "Instagram", "designed".

This script re-runs the new extractors against the data already stored in
Turso (no external API calls) to clean those values up.

## Workflow

```
backup -> dry-run -> review log -> apply -> review ambigus manually
```

1. **Backup first.** `--apply` and `--apply-all` will refuse to run unless
   a backup exists in `data/backups/` newer than 1 hour. If none, the
   script will create one automatically before proceeding.

2. **Dry-run to inspect impact.** This is the default mode and never
   touches the DB.

3. **Review the JSONL log** (`data/re-extraction-YYYYMMDD-HHMMSS.jsonl`).
   See queries below.

4. **Apply auto-fix changes** with `--apply`. These are high-confidence:
   the stored value is invalid under the new validator, and either no
   replacement was found (NULL) or one was extracted from
   `description_preview`.

5. **Optionally apply probable-fix changes** with `--apply-all`. These
   are cases where the stored handle is technically valid but the new
   extractor disagrees — usually because the description mentions a
   different account.

6. **Manually review `ambigu` entries.** These are leads whose handle
   passes validation but the extractor can't regenerate it from
   `description_preview` (likely because the mention sits beyond the
   500-char preview cap). Flagged but never auto-touched.

## Commands

```bash
# Take a snapshot
npm run backup-turso

# Dry-run on every lead (default)
npm run re-extract

# Dry-run on a single field
npm run re-extract -- --field instagram

# Dry-run on a single lead
npm run re-extract -- --lead-id 42 --verbose

# Apply auto-fixes only
npm run re-extract -- --apply

# Apply auto + probable
npm run re-extract -- --apply-all
```

## Classification rules

| Confidence | Reason                                           | Auto-applied with `--apply` | With `--apply-all` |
|------------|--------------------------------------------------|----------------------------|--------------------|
| `auto`     | `old_invalid_new_found`                          | yes                        | yes                |
| `auto`     | `old_invalid_no_replacement` (NULLs the field)   | yes                        | yes                |
| `auto`     | `old_invalid_email` (NULLs email + cascade)      | yes                        | yes                |
| `auto`     | `old_invalid_new_from_links` (website fix)       | yes                        | yes                |
| `probable` | `old_valid_but_new_extractor_disagrees`          | no                         | yes                |
| `ambigu`   | `old_valid_no_replacement_in_preview`            | never                      | never              |
| `auto`     | `unchanged`                                      | n/a (no-op)                | n/a (no-op)        |

Email NULLs cascade to `email_source`, `email_verified`, and
`email_verified_at` so a future re-enrichment will start from a clean
slate when ZeroBounce gets re-invoked.

## JSONL log format

One JSON object per line:

```json
{
  "timestamp": "2026-04-16T12:00:00.000Z",
  "lead_id": 123,
  "channel_name": "Marty Music",
  "field": "instagram_handle",
  "old_value": "ht",
  "new_value": null,
  "reason": "old_invalid_no_replacement",
  "confidence": "auto",
  "applied": true,
  "mode": "apply"
}
```

The runner skips `unchanged + auto` rows from the log to keep it
focused on actual signal. `unchanged + ambigu` rows are kept so they
can be filtered for manual review.

## Useful jq queries

```bash
# Pretty-print the whole log
jq . data/re-extraction-YYYYMMDD-HHMMSS.jsonl

# Just the leads needing manual review
jq 'select(.confidence == "ambigu")' data/re-extraction-...jsonl

# Only handles that got cleared (most common Phase 1 fix)
jq 'select(.field == "instagram_handle" and .new_value == null)' data/...

# Probable-fix cases (only applied with --apply-all)
jq 'select(.confidence == "probable")' data/...

# Counts per (field, reason)
jq -r '"\(.field)\t\(.reason)"' data/... | sort | uniq -c | sort -rn
```

## Backup format

`data/backups/leads-YYYYMMDD-HHMMSS.json` is a single JSON document with
the full `leads` and `outreach_events` tables. To restore manually,
write a small script that iterates the array and `INSERT OR REPLACE`s
the rows.
