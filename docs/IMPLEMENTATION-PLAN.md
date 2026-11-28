# Implementation Plan

**Status: Phase 0 Complete - Ready for Phase 1**

This plan reconciles the "Inno-AI as a SaaS: the end-to-end plan" (Nov 26, 2026) with the current repository state.

## Repository State (as of session start)

- **Commit**: `b8c92bf` - "Run the EU backfill from a cron trigger instead of a token (#10)"
- **Git**: `origin https://github.com/shahed1475/Inno-AI.git`
- **Tests**: 26 passing
- **EU Data**: 15,768 rows in `eu_rules` table (verified via `.logs/eu.jsonl`)
- **Schema Drift**: `migrations/0001_init.sql` is missing `eu_rules` table and indexes

---

## Phase 1: Schema and Data Foundation

The EU Union list is already imported (15,768 rows, 283 distinct E-codes). The `eu_rules` table exists in `schema.ts` but not in migrations. The current `matcher.ts` and `data.ts` use the old 65-row demo dataset.

### Phase 1A: Fix Schema Drift (Critical)

| ID | Task | Acceptance |
|----|------|------------|
| 1A.1 | Add `eu_rules` table and indexes to `migrations/0001_init.sql` | Schema matches `SCHEMA` in `src/schema.ts` |
| 1A.2 | Add test that migration DDL matches runtime schema | Test fails if drift detected |

### Phase 1B: Update Matcher to Use EU Data

| ID | Task | Acceptance |
|----|------|------------|
| 1B.1 | Modify `loadEntries()` to join `ingredients`, `rules`, `eu_rules` | EU rules become authoritative for EU status |
| 1B.2 | Add food category to `Entry` type and matching logic | Checker asks "what is the product?" |
| 1B.3 | Expose EU rule details (citation, effective date) in API response | Verdict includes provenance |

### Phase 1C: Fix Known Issues

| ID | Task | Fixes |
|----|------|-------|
| 1C.1 | Add `truncated: true` to API when `MAX_ITEMS` truncates | H1 |
| 1C.2 | Fix `recordStats` to count checks (not market rows) | H5 |
| 1C.3 | Make batch updates feed `flag_counts` | H4 |

---

## Phase 2: SaaS Infrastructure (Tenant Isolation)

### Phase 2A: Database Tenancy

| ID | Task | Acceptance |
|----|------|------------|
| 2A.1 | Add `tenant_id` to all user-owned tables (`tenants`, `users`, `memberships`, `sessions`, `projects`, `formulations`, `reports`, `watchlist`, `usage`) | No table stores tenant data without tenant_id |
| 2A.2 | Add migration `0002_tenants.sql` | Forward-only, non-destructive |
| 2A.3 | Add `tenant_id` column to shared tables (`ingredients`, `rules`, `eu_rules`, `dataset_versions`, `unknown_terms`) with a partial unique index to prevent cross-tenant leakage |

### Phase 2B: Authentication

| ID | Task | Acceptance |
|----|------|------------|
| 2B.1 | Install Better Auth (npm package) | Works with D1 |
| 2B.2 | Add `src/middleware/auth.ts` | Resolves session, throws 401 for unauthenticated |
| 2B.3 | Add `src/middleware/tenant.ts` | Sets `req.tenantId` from session |
| 2B.4 | Add `POST /api/auth/*` routes | Delegates to Better Auth |

### Phase 2C: Plan Limits

| ID | Task | Acceptance |
|----|------|------------|
| 2C.1 | Add `limits.ts` middleware | Enforces checks/batch/API limits per plan |
| 2C.2 | Define `Free`, `Starter`, `Pro`, `Team` tiers | Matches pricing document |

---

## Phase 3: API Expansion

New endpoints (tenant-scoped):

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/org` | GET/POST | Organization management |
| `/api/org/invite` | POST | Invite members |
| `/api/org/member/:id` | PATCH | Remove member |
| `/api/projects` | GET/POST | List/create projects |
| `/api/projects/:id` | GET/PATCH/DELETE | Project CRUD |
| `/api/reports` | POST | Save report |
| `/api/reports/:id` | GET | Get report |
| `/api/reports/:id/pdf` | GET | PDF export |
| `/api/watchlist` | GET/POST | Watchlist CRUD |
| `/api/watchlist/:id` | DELETE | Remove item |
| `/api/billing/checkout` | POST | Stripe checkout |
| `/api/billing/portal` | POST | Stripe customer portal |
| `/api/billing/webhooks/stripe` | POST | Stripe webhook handler (idempotent) |
| `/api/admin/stats` | GET | Admin dashboard stats (requires admin role) |
| `/api/admin/accounts` | GET | Search accounts (requires admin role) |
| `/api/admin/queue` | GET | Curation queue (requires admin role) |
| `/api/admin/rules/:id/publish` | POST | Publish rule draft (requires admin role) |

---

## Phase 4: Scheduled Jobs

| ID | Job | Purpose |
|----|-----|---------|
| 4.1 | Dataset sync | Re-import EU data, check for updates |
| 4.2 | Watchlist alerts | Email/notify when rules change |
| 4.3 | Stripe reconciliation | Daily sync of subscriptions |

---

## Phase 5: Frontend (React + Vite)

### Phase 5A: App Shell

| ID | Task | Acceptance |
|----|------|------------|
| 5A.1 | Create `/app` React bundle | Routes under Hono, lazy-loaded |
| 5A.2 | File-based router | e.g., `/app/projects/:id`, `/app/reports/:id` |
| 5A.3 | TanStack Query client | Shared with `/src/lib` |

### Phase 5B: Component Library

| ID | Components | Notes |
|----|------------|-------|
| 5B.1 | shadcn/ui primitives | Theme uses existing brand colors |
| 5B.2 | Tremor dashboard blocks | Charts for stats |
| 5B.3 | Shared Zod schemas | Backend validation |

### Phase 5C: Screens

| Group | Screen | Features |
|-------|--------|----------|
| Marketing | Home | Current checker + social proof |
| Marketing | Pricing | 4 tiers, published prices |
| Marketing | How it works | Pipeline explanation |
| Marketing | Changelog | Dataset updates |
| Marketing | Legal | Terms, privacy, liability |
| App | Checker | Current tool + save to project |
| App | Dashboard | Stats charts |
| App | Projects | List, CRUD |
| App | Reports | Paginated list, PDF export |
| App | Watchlist | Alerts for tracked additives |
| App | Team | Invite, role management |
| App | Billing | Plan upgrade, invoices |
| App | Settings | Profile, API keys |
| Admin | Overview | Signups, checks, failures |
| Admin | Accounts | Search, impersonate |
| Admin | Queue | Curation queue table |
| Admin | Dataset | Rule editor |

---

## Phase 6: Testing

| Type | Scope |
|------|-------|
| Unit | `matcher.ts`, `db.ts`, new utility functions |
| Integration | API routes (existing test runner) |
| Tenant isolation | Assertions that tenant A cannot read tenant B's data |
| Limits | Boundary tests for plan limits |
| Webhooks | Idempotency tests for Stripe replay |

---

## Rollback Strategy

| Component | Rollback |
|-----------|----------|
| Schema changes | `wrangler d1 migrations revert` (forward-only migrations are additive) |
| EU data | Re-import from public source (CC BY 4.0) |
| Code | `git revert` per commit |

---

## Open Questions

1. **Verdict precedence**: When EU Union list disagrees with curated demo row, which wins?
   - *Recommendation*: EU Union list wins (authoritative source). Demo data in `data.ts` becomes only a fallback until EU data covers all ingredients.

2. **Food category**: Is the checker category-agnostic, or must it ask "what is the product?"
   - *Recommendation*: Add category as optional parameter. Default to "all categories" (most permissive interpretation) for backward compatibility.

3. **Deployment**: Canonical target?
   - *Recommendation*: Worker (supports cron, no separate Pages needed).

---

## Kill Criterion

If the EU data curation takes more than ~10 minutes per additive after automation runs, stop and keep the current free portfolio piece (which demonstrably works).

**Current status**: EU data is imported via automated pipeline from official EC open data - no manual curation required. The data quality gate has passed.

---

## Implementation Order

1. Phase 1A: Fix schema drift (migrations)
2. Phase 1B: Update matcher to use EU data
3. Phase 1C: Fix truncation and stat counting
4. Phase 2A: Add tenant_id columns
5. Phase 2B: Add authentication middleware
6. Phase 2C: Add plan limits
7. Phase 3: API expansion
8. Phase 4: Scheduled jobs
9. Phase 5: Frontend
10. Phase 6: Tests

Each phase should have:
- Implementation
- Independent review (GLM/DeepSeek)
- Test run
- Manual verification