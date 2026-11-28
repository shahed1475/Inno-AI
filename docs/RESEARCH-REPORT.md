# Research Report

Research was limited to what changes decisions in this repo. Web search was unavailable
(HTTP 402 from the search backend); official documentation was fetched directly.

## R1 — D1 write budget decides whether `recordStats` is safe

Source: https://developers.cloudflare.com/d1/platform/pricing/ (page modified 2026-10-30)
and https://developers.cloudflare.com/d1/platform/limits/ (modified 2026-11-20).

Findings:

- Workers Free: **100,000 rows written/day**, 5 million rows read/day, 5 GB storage,
  10 databases.
- A `db.batch()` counts as **one query** against the 50-queries-per-invocation limit, but
  every statement in it still counts as rows written.
- D1 is single-threaded per database; throughput ≈ 1 / query duration.
- Maximum bound parameters per query: 100. Maximum SQL statement length: 100 KB.

Decision: `recordStats` must be bounded per request, and the per-ingredient `flag_counts`
upserts must be aggregated in memory before writing. Budget target: ≤ 10 rows written per
`/api/check` regardless of list length. That is a 30× reduction from the 302-row worst case
found in the audit.

## R2 — Workers AI model chain is still valid, but not the best available

Sources: Cloudflare docs search (`llama-3.1-8b-instruct-fp8` page exists) and the Workers AI
pricing page.

Findings:

- `@cf/meta/llama-3.1-8b-instruct-fp8` and `@cf/meta/llama-3.2-3b-instruct` both still
  exist, so the current fallback chain in `src/api.ts:147` is not broken.
- Pricing: llama-3.1-8b-fp8 $0.152/M in, $0.287/M out; llama-3.2-3b $0.051/M in,
  $0.335/M out.
- Newer, cheaper-or-stronger options are listed in the same catalogue, e.g.
  `@cf/zai-org/glm-5.3-flash`, `@cf/deepseek-ai/deepseek-v4-flash-0731`,
  `@cf/openai/gpt-oss-20b`, `@cf/meta/llama-3.1-8b-instruct-fast`.
- The model's output schema includes `tool_calls`, so tool use is available if the assistant
  ever needs it.

Decision: keep the existing chain as the fallback floor; treat a model upgrade as a separate
change with a measured comparison, not a drive-by edit. Do not add a paid dependency.

## R3 — The EU source ignores `Range`, so the import strategy must change

Verified against the live endpoint (local Worker, 2026-11-28):

```
GET /api/admin/eu-import?bytes=4096
→ {"ok":true,"status":200,"ranged":false,"offset":0,"nextOffset":3273,"lines":2,"rows":2}
```

The server returns 200 with the whole body, so `importChunk`'s window is only a *decode*
window; the transfer is always from byte 0. The code comment at `src/import/eu.ts:154`
already states this. Consequences: cost grows quadratically with the number of windows, and
the free-tier CPU budget (10 ms) is very unlikely to absorb 4 MB of JSON parsing per window.

Decision: the import should read the file **once**, streamed, in a single invocation, and
write in bounded batches — or be moved off the request path entirely (a one-off
`wrangler d1 execute --file` seed, then a monthly refresh). Re-import is required anyway
because production limits are null (audit C2).

## R4 — Licensing and attribution

The EU dataset is CC BY 4.0 (already credited in `public/index.html:159`). CC BY 4.0 permits
commercial use and derivatives with attribution. No new dependency is proposed, so no new
licence obligations are introduced.

## Dependencies considered and rejected

| Candidate | Why rejected |
| --- | --- |
| Hono / itty-router | The router is ~20 lines of `if`; a framework adds bundle size and a migration with no functional gain. |
| zod for request validation | Would help, but the existing hand-written validators are tested-by-hand and small; revisit only if the API surface grows. |
| miniflare/vitest-pool-workers for API tests | `wrangler dev` + `fetch` against a real local D1 already exercises the real runtime; a test harness can come later if CI needs it without a server. |
| CSV/streaming parser library for the EU import | Node/Workers built-ins suffice; a dependency would not fix the transfer cost, which is the actual problem. |
