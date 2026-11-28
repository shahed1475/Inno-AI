# Phase One — Project Audit

Audited: 2026-11-28. Repository `shahed1475/Inno-AI`, branch `main`, HEAD `b8c92bf`, working tree clean.
Every finding below cites the file and line it comes from, plus how it was verified.

## 0. What the project is

Cloudflare Worker + D1 (SQLite) + Workers AI. Static UI in `public/` (vanilla JS), API in
`src/api.ts`, matching logic in `src/matcher.ts`, dataset in `src/data.ts`, EU open-data
import in `src/import/eu.ts`, Pages Functions entry in `functions/api/[[path]].ts`.

Inventory of working functionality (verified locally, see TEST-REPORT.md):

| Feature | Status | Evidence |
| --- | --- | --- |
| `GET /api/health` | works | returns `{"ok":true,"ingredients":65}` |
| `POST /api/check` | works | EU/US verdicts differ correctly for E171 |
| `POST /api/batch` | works | 400 above 50 rows, per-row verdicts |
| `POST /api/assistant` | works with retrieval fallback | AI binding unreachable locally, falls back as designed |
| `GET /api/ingredients` | works | 65 rows |
| `GET /api/stats` | works | aggregates present |
| `GET /api/reports/:id` | works | save + fetch round-trip verified |
| SPA fallback `/r/<id>` | works | 200 from asset binding |
| EU import | works, data unused | production has 11,367 rows |

## 1. Critical

### C1 — The imported EU Union list never affects a verdict

`eu_rules` (11,367 rows in production, 281 additives) is written by `src/import/eu.ts` and
exposed only as a counter through `GET /api/eu-coverage` (`src/api.ts:238`). It is never
joined into `loadEntries` (`src/db.ts:55-66`), never read by `src/matcher.ts`, and the
frontend never calls `/api/eu-coverage` (grep of `public/app.js` finds no reference).

Consequence: the largest engineering asset in the repo — an official, machine-readable,
CC BY 4.0 regulation dataset — contributes nothing to the product. EU verdicts still come
from the 65 hand-written rows in `src/data.ts`. The README's "EU vs US side by side" is
therefore hand-curated demo data, not the Union list.

### C2 — 7,760 maximum-level rules in production have a null limit

Production `GET /api/eu-coverage` returns `withNumericLimit: 0` while reporting
`{"type":"ML","n":7760}`. The cause is documented in the code itself: `toNumber`
(`src/import/eu.ts:79-86`) was changed to accept strings in commit `183da74`, *after* the
backfill had already run. `meta.eu_import_done = "1"` then makes `importStep`
(`src/import/eu.ts:304`) skip forever.

Consequence: the limit values that make the dataset useful are missing, and no code path
will ever re-fetch them. Any feature built on `eu_rules` starts from broken data.

### C3 — Unbounded, unauthenticated writes to D1

`recordStats` (`src/api.ts:61-79`) issues one `INSERT INTO checks` per market plus one
`flag_counts` upsert per flagged ingredient per market. With `MAX_ITEMS = 150` and two
markets a single `POST /api/check` can write **302 rows**. `POST /api/batch` multiplies that
by 50 rows. There is no rate limiting, no bot check and no cap.

D1 Workers Free allows 100,000 rows written/day (Cloudflare D1 pricing doc, 2026-10-30).
So ~330 requests exhaust the daily write budget and every D1 write in the app starts
failing — including `/api/check`, which is the product.

## 2. High

### H1 — Silent truncation at 150 items produces a confident wrong verdict

`run` (`src/api.ts:53-58`) does `parseList(text).slice(0, MAX_ITEMS)` and returns a verdict
with no indication that items were dropped. A 6,000-character list can easily exceed 150
items. The user sees "Compliant" for a product whose banned additive was item 151.
Same in `batch` (`src/api.ts:113`).

### H2 — `migrations/0001_init.sql` is out of sync with `src/schema.ts`

`schema.ts:14-16` creates `eu_rules` and two indexes; the migration does not. `npm run
db:migrate` therefore produces a database the runtime does not match, while the comment in
`schema.ts:1` claims they are the same statements.

### H3 — No tests for the API layer

`test/` covers `matcher.ts` (8 tests), `import/eu.ts` (11 tests) and static UI wiring
(7 tests). `src/api.ts` — 260 lines, every request-validation and error path — has zero
tests. `test/ui.test.ts:20-27` stubs `fetch` with an empty payload, so no request/response
contract is exercised. The 400/404/403 paths I verified by hand (TEST-REPORT.md) are
regression-prone.

### H4 — Batch checks do not feed `flag_counts`

`check` calls `recordStats`, `batch` (`src/api.ts:123-128`) only inserts `checks` rows. The
dashboard's "Most flagged additives" therefore ignores batch traffic — two code paths for
one metric.

### H5 — "Compliance checks run" counts markets, not checks

One user check with both markets selected inserts two `checks` rows, and the tile sums
`COUNT(*)`. Verified locally: one `POST /api/check` produced `"checks": 2, "items": 10`.
The dashboard overstates the number of checks by the number of markets selected.

## 3. Medium

### M1 — EU import cost model is expensive and likely over the free CPU budget

`importChunk` (`src/import/eu.ts:160`) sends a `Range` header that the endpoint ignores
(verified locally: `"ranged": false` for a 4,096-byte window). Each window therefore
re-reads the file from byte 0 and discards bytes by streaming. `importStep` runs 3 windows
of 4 MB per cron tick, every 5 minutes (`wrangler.jsonc:20`), so a run transfers
≈12 MB and decodes up to 12 MB of JSON. `parseWindow` builds every row in memory. The
comment at `src/import/eu.ts:154` records that 1 MB parsed 477 records "well inside the CPU
budget"; 4 MB is four times that per window, three times per run.

### M2 — Dead code in the shipped bundle

`tryVariant` (`src/import/eu.ts:214`) and `measure` (`src/import/eu.ts:238`) are exported but
referenced nowhere outside their own module — leftovers from the probing commits
(`aea7bfa`, `cf68ddf`). `measure` streams an entire remote file.

### M3 — Reports accumulate forever

`reports` (`src/schema.ts:9`) has no TTL, no delete route and no cap. Storage is 5 GB on the
free plan; there is no way to reclaim it through the app.

### M4 — `newId()` has modulo bias

`src/api.ts:82-84` maps random bytes with `x % 36`. 256 mod 36 = 4, so digits 0–3 are ~1.6×
more likely. Entropy is still ~51 bits, so this is cosmetic, not a security hole.

### M5 — `check` records stats twice when a report is saved

`runCheck(true, title)` (`public/app.js:139`) re-runs the whole check, so saving a report
also writes a second set of `checks`/`flag_counts` rows for the same product.

### M6 — No timeout on outbound fetches

`importChunk`, `tryVariant` and `measure` call `fetch` with no `AbortSignal.timeout`. A slow
upstream holds the invocation until the platform kills it.

## 4. Low / observations

- `importStep` (`src/import/eu.ts:312`) treats `consumed === 0` as end-of-file, so a final
  record without a trailing newline is dropped.
- `listIngredients` returns `e.rules.EU`/`e.rules.US` that can be `undefined`; the UI would
  throw on `i[m].status` (`public/app.js:273`) if a market rule were ever missing.
- `assistant` embeds retrieved rows in the system prompt. The dataset is trusted, but the
  retrieval hit list is built from user text; the blast radius is limited to echoing
  dataset rows.
- CSP (`public/_headers`) looks correct for Tesseract 5 (`wasm-unsafe-eval`, blob workers,
  `tessdata.projectnaptha.com`), but OCR has not been exercised in a real browser.
- Accessibility is above average: skip link, `aria-current`, `role="alert"`, labelled
  fieldsets, `prefers-reduced-motion`. The dashboard chart has an `aria-label` but no
  table equivalent.
- `LICENSE` is MIT and matches `package.json`.

## 5. Requirements traceability

**Blocked.** The mission refers to "the complete implementation plan supplied through the
Claude artifact". No artifact was supplied in the session and none exists on disk
(searched the project, `~/Desktop`, `~/Downloads` for `*artifact*`, `*claude*`, `docs/`).
Phase Two cannot be executed, so the requirement table, the proposed architecture and the
phased task list stay provisional in `IMPLEMENTATION-PLAN.md`.
