# Architecture

## Current (as found)

```
Browser (public/index.html + app.js, vanilla JS, no build step)
   │  fetch /api/*
   ▼
Cloudflare Worker  src/index.ts
   ├── /api/*  ──────────────► handleApi (src/api.ts)
   │                             ├── ensureSchema (src/db.ts)  → D1 DDL + SEED upsert
   │                             ├── loadEntries  (src/db.ts)  → ingredients + rules + substitutes
   │                             ├── evaluate     (src/matcher.ts)  pure
   │                             └── assistant    → Workers AI (llama-3.1-8b-fp8, llama-3.2-3b)
   └── everything else ──────► ASSETS (Workers Static Assets, SPA fallback)

Cron (*/5 min) src/index.ts scheduled → importStep → EU SANTE open data → eu_rules
```

D1 tables: `ingredients`, `rules`, `substitutes`, `checks`, `flag_counts`, `reports`,
`meta`, `eu_rules` (+ 3 indexes).

Second deployment target: Pages Functions `functions/api/[[path]].ts` reuses `handleApi`
verbatim. Pages has no cron, so `eu_rules` is only filled on the Worker target.

## Observations

1. Two independent rule sources exist — `rules` (hand-curated, 65 additives) and `eu_rules`
   (official, 11,367 rows) — and only the first is wired into verdicts. The seam between
   them is the central design decision this project still has to make.
2. `evaluate` is pure and takes `Entry[]`, so a merged rule source can be introduced behind
   `loadEntries` without touching the matcher's contract.
3. `handleApi` creates the schema on every request path (`src/api.ts:230`), so cold starts
   pay for `ensureSchema` before `/api/health` can answer.

## Proposed (provisional — pending the Claude plan)

```
                 ┌─────────────── D1 ───────────────┐
 ingredients ────┤ rules (curated, reviewed)        │
                 │ eu_rules (official, imported)    │──► mergeLayer ──► Entry[] ──► evaluate (unchanged)
                 │ substitutes                      │
                 └──────────────────────────────────┘
```

Rules for the merge, so the demo dataset and the official list cannot silently disagree:

- `rules` keeps priority when present; `eu_rules` fills gaps and adds per-category limits.
- A verdict that depends on a food category must say so; the current API has no category
  input, so the first step is additive (show the Union-list rows for a matched additive)
  rather than a silent replacement.
- Every merged row carries provenance (`curated` | `eu-open-data` + legislation reference)
  so the UI can cite it.

This is a sketch, not an approved design. It exists to show the seam is compatible with the
existing pure matcher.
