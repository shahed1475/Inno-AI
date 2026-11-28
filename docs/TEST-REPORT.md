# Test Report

All results below were executed on 2026-11-28 against the local working tree
(`main` @ `b8c92bf`). Nothing here is inferred from reading code.

## Baseline (before any change)

| Check | Command | Result |
| --- | --- | --- |
| Install | `npm ci` | ok, 0 vulnerabilities |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | pass, exit 0 |
| Unit/UI tests | `npm test` | **26 pass, 0 fail** (1.42 s) |
| Local server | `npx wrangler dev --port 8787 --local` | ready on 127.0.0.1:8787 |

## Manual API verification (local Worker + local D1)

| Case | Request | Observed |
| --- | --- | --- |
| Health | `GET /api/health` | `{"ok":true,"ingredients":65,"database":"Cloudflare D1"}` |
| Mixed list | `POST /api/check` `{water, sugar, titanium dioxide (E171), Red 40, mystery gel}` | EU `Not compliant` (1 banned), US `Compliant with conditions`; 5 results |
| No markets | `POST /api/check` `markets: []` | `400 markets must be a list of EU and/or US.` |
| Invalid JSON | `POST /api/check` body `nope` | `400 Send a JSON object body.` |
| Blank text | `POST /api/check` `"   "` | `400 ingredients must be a non-empty string.` |
| Over-long text | 6,001 chars | `400 Ingredient list too long (max 6000 characters).` |
| Batch over cap | 51 rows | `400 Too many rows (max 50).` |
| Save report | `POST /api/check` `save:true` | id `hc89qsoz9o`; `GET /api/reports/hc89qsoz9o` returns title, ingredients, markets |
| Bad report id | `GET /api/reports/ZZZZ` | `404 Report not found.` |
| Unknown route | `GET /api/nope` | `404 Not found` |
| Assistant | `POST /api/assistant` | retrieval answer, `mode:"retrieval"`, `note:"AI unavailable: Binding AI needs to be run remotely"` |
| SPA fallback | `GET /r/abcdefghij` | `200 text/html` |
| EU import probe | `GET /api/admin/eu-import?bytes=4096` | `status 200, ranged false, rows 2, nextOffset 3273` (2.4 s) |
| EU coverage (local) | `GET /api/eu-coverage` | all zeros — the cron never ran locally |

## Production read-only checks (2026-11-28)

| Endpoint | Observed |
| --- | --- |
| `GET /api/health` | `{"ok":true,"ingredients":65}` |
| `GET /api/eu-coverage` | `rules 11367, additives 281, categories 120, withNumericLimit 0, quantumSatis 2838, newestRule 2024-12-16`, types `ML 7760 / quantum satis 2838 / null 769` |
| `GET /api/stats` | `checks 11, items 96, banned 19, restricted 31` |

`withNumericLimit: 0` next to `ML: 7760` is the evidence for audit finding **C2**.
No POST was sent to production, so no production rows were written during this audit.

## Not covered

- Workers AI inference (the binding only runs remotely; needs the deployed Worker or a
  Cloudflare API token). The fallback path was verified instead.
- Browser/OCR behaviour (Tesseract.js, clipboard, print) — no browser run yet.
- Concurrent-request behaviour and D1 write limits.
- `npm run pages:build`.

## Gaps to close in the implementation phase

1. No tests exist for `src/api.ts` at all (audit **H3**).
2. No test asserts that `migrations/0001_init.sql` matches `src/schema.ts` (audit **H2**).
3. No test covers the 150-item truncation (audit **H1**).
4. No end-to-end test drives the real UI against a real Worker.
