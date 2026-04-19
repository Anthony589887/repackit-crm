# SQL conventions for datetime comparisons

Short version: **never compare datetime columns with raw `>=` / `<=` /
`<` / `>`. Always wrap both sides in `julianday()`.**

## The bug we hit (Chantier 2.6.1 demi-batch 1)

Dans Turso/SQLite, les comparaisons de strings datetime ISO ne sont
**pas** safe. Exemple réel :

```sql
SELECT COUNT(*) FROM leads
 WHERE scraped_at >= datetime('now', '-30 minutes');
```

Avant le fix, cette query retournait `46` alors qu'on attendait `31`. Pourquoi :

- `scraped_at` est stocké en ISO-8601 avec séparateur `T` et suffixe `Z` :
  `'2026-04-19T18:18:34.258Z'` (format émis par `new Date().toISOString()`
  ou par `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).
- `datetime('now', '-30 minutes')` retourne un format différent : séparateur
  espace, pas de `Z` : `'2026-04-19 18:52:50'`.
- SQLite applique une **comparaison de TEXT** (lexicographique) par défaut
  quand les deux opérandes sont des strings.
- Les 10 premiers caractères (la date `YYYY-MM-DD`) matchent. À la
  position 10, `'T'` (0x54) > `' '` (0x20). **Donc toute date ISO du même
  jour est ">=" au cutoff, peu importe l'heure**.

Conséquence : 15 leads vieux de plusieurs heures apparaissaient dans le
filtre "dernières 30 minutes".

## The fix

Wrap les deux côtés de la comparaison dans `julianday()` :

```sql
SELECT COUNT(*) FROM leads
 WHERE julianday(scraped_at) >= julianday(datetime('now', '-30 minutes'));
```

`julianday()` parse les deux formats (avec `T`/`Z` ou avec espace) et
renvoie un `REAL` (jours depuis l'ère julienne). La comparaison
numérique est alors correcte.

## Quand utiliser `strftime()` vs `datetime()`

### Écritures (INSERT / UPDATE / DEFAULT)

Utiliser **`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`** pour poser un
timestamp ISO avec `T` et `Z` — cohérent avec ce que produit
`new Date().toISOString()` côté JS et ce qui est lu par `new Date(...)`.

```sql
UPDATE leads SET last_response_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE id = ?;
```

Les anciens `updated_at = datetime('now')` déjà en place restent OK pour
les colonnes d'audit (`created_at`, `updated_at`) qu'on ne compare pas
avec un cutoff. Pour les nouvelles colonnes ou les champs comparés,
préférer `strftime(...)`.

### Comparaisons (WHERE)

Toujours `julianday()` :

```sql
-- OUI
WHERE julianday(col) >= julianday(datetime('now', '-30 minutes'))
WHERE julianday(col) <= julianday(?)           -- ? = ISO string depuis JS

-- NON (fragile, peut marcher par coïncidence)
WHERE col >= datetime('now', '-30 minutes')
WHERE col <= ?
```

## Cas particulier : input HTML5 `type="date"`

Le datepicker HTML5 produit une string de 10 caractères (`'2026-04-19'`),
pas un ISO complet. En lexical, `'2026-04-19' < '2026-04-19T19:00:00.000Z'`
parce que la string courte est un préfixe. C'est accidentellement la bonne
ordering ("due aujourd'hui" passe `<= now()`), mais le wrap `julianday()`
reste recommandé : il normalise les deux formats de façon explicite.

Voir `lib/__tests__/datetime-comparison.test.ts` pour les tests de
non-régression qui pinnent ce comportement.

## Emplacements audités & patchés (Chantier 2.6.2)

- [x] `scripts/diagnostics/pilot-report.ts` — 3 comparaisons `scraped_at`
- [x] `lib/db.ts` `getFollowUps` — `next_follow_up <= ?`
- [x] `lib/db.ts` `getOutreachCountsToday` — `last_contacted_at >= ?`
- [x] `scripts/diagnostics/demi-batch-1-report.ts` — fixé au chantier précédent
- [x] `scripts/backfill-activity.ts` — julianday déjà utilisé
- [x] `scripts/migrations/004-flag-inactive.ts` — julianday déjà utilisé

Aucun autre site trouvé via `grep -rn "datetime(" "julianday(" "scraped_at"
"last_contacted_at" "last_response_at" "next_follow_up"
"last_video_published_at"`.
