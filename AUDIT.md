# SOC5 Outbound - Full Repository Audit

Audit date: 2026-12-10
Scope: whole repository at `main` (Laravel 12 + React/Vite + Supabase).

This document is the input for the rebuild. It records what exists, what is
weak, and what must stay the same.

---

## 1. Inventory (measured, not estimated)

| Area | Count | Location |
| --- | --- | --- |
| Laravel PHP files | 102 | `backend/app` |
| Laravel feature tests | 51 | `backend/tests/Feature` (+ 5 unit tests) |
| ALTER/create SQL migrations | 58 | `supabase/migrations` |
| Frontend source files | 347 | `frontend/src` |
| Frontend pages | 23 | `frontend/src/pages` |
| Frontend components | 180+ | `frontend/src/components` |
| Frontend lib modules | 74 | `frontend/src/lib` |
| Edge Functions | 2 | `supabase/functions/sync-clusters`, `sync-intraday` |
| Console commands | 15 | `backend/app/Console/Commands` |
| Queue jobs | 5 | `backend/app/Jobs` |
| Outbox handlers | 4 | `backend/app/Features/Outbox/Handlers` |
| API routes | 45 (x2: `/v1` and unversioned alias) | `backend/routes/api.php` |

## 2. Current stack

| Layer | Current | Notes |
| --- | --- | --- |
| API | Laravel 12, PHP 8.2+ (image 8.3.36) | Modular monolith under `App\Features\*` |
| Frontend | React 19 + Vite 8 + TypeScript 7 | SPA, client-side routing |
| Server state | TanStack Query 5 | 15 s polling |
| Client state | Zustand 5 | filters, view role |
| Styling | Tailwind 4 + Radix + `@astryxdesign` + Stylex | three styling systems at once |
| Database | PostgreSQL via Supabase | 58 forward-only SQL migrations, RLS |
| Auth | Supabase Auth (OTP, Google, SeaTalk) + Sanctum-style session cookies | Bearer token validated by calling `/auth/v1/user` on each request |
| Realtime | Supabase Realtime (`postgres_changes`) | plus polling fallback |
| Queue | Laravel `database` queue + `schedule:work` container | outbox table `workflow_outbox` |
| Cache | Redis (compose) with DB fallback session handler | not used for API caching |
| Integrations | SeaTalk Approval Center, SeaTalk events, Google Sheets | token providers, HMAC callbacks |
| Deploy | Jenkins -> Lightsail VM (Docker Compose), Cloudflare Pages + Tunnel | API behind NGINX |
| Observability | Sentry (Laravel + React), PostHog, structured request logs | k6 load tests in `tests/load` |

## 3. Architecture as built

```text
Browser (React SPA)
  |-- Supabase JS  --> Supabase Auth (OTP / Google / SeaTalk)
  |-- fetch /api/v1 --> NGINX --> Laravel (api, scheduler containers)
                                   |-- Supabase Auth /auth/v1/user
                                   |-- PostgreSQL (service role)
                                   |-- workflow_outbox -> database queue worker
                                   |-- SeaTalk API, Google Sheets API
Google Apps Script --> Supabase Edge Functions --> PostgreSQL
```

Observations that matter for the rebuild:

1. **Business rules live in one policy class.** `RequestWorkflowPolicy` is a pure
   function of `WorkflowFacts`. This is the single most important thing to port
   unchanged. It has a PHPUnit matrix test and a frontend parity test
   (`workflowPolicyParity.test.ts`), so it is safe to port first and test hard.
2. **Writes are transactional and event-sourced by hand.** Request row +
   `request_events` row + `workflow_outbox` intents are written in one
   transaction. Notification, SeaTalk and Google Sheets side effects run after
   commit.
3. **The frontend duplicates policy knowledge.** `lib/workflow.ts`,
   `lib/requestActionPolicy.ts` and `workflowPolicyParity.test.ts` mirror the
   backend. The rebuild should generate this from shared Zod contracts instead.
4. **Auth does one HTTP call to Supabase per API request.** A 30 s cache hides
   some of it. JWT verification with the Supabase JWKS removes the network hop.
5. **Two migration tracks exist**: `001..023_*.sql` and `2026*_*.sql`. They
   overlap, and at least one index migration fails on a fresh database when run
   in filename order.
6. **Legacy status values are gone from code but not from history.**
   `REJECTED_BY_MM` -> `CANCELLED` and `CONFIRMED` -> `DOCKED` were rewritten by
   migration with no down path. Live data must be checked before cutover.

## 4. Findings

Severity: Critical > High > Medium > Low. Status is what this audit verified.

### 4.1 Data and schema

| Sev | Finding | Evidence |
| --- | --- | --- |
| High | 58 migrations in two naming tracks overlap; fresh-database order is not reproducible | `supabase/migrations/001..023` and `2026*` both define indexes on the same tables |
| High | Status rewrite has no down path | `20261009000000_normalize_legacy_request_statuses.sql` |
| Medium | No retention policy for `workflow_outbox`, `seatalk_callback_events`, `notifications`, `idempotency_keys`, failed jobs | prune commands exist but are partial |
| Medium | `profiles` is joined through a text cast instead of the PK in reporting queries | audit 2026-11-11 |
| Medium | Duplicate index definitions across migrations (`clusters(cluster_name)`, `requests(cluster)`) | `20261110100000`, `20261208000100` |
| Medium | Email uniqueness is case-sensitive (`unique(email)`) | `001_initial_schema.sql` |
| Low | All FTE roles can read full `profiles` rows through RLS | `001` policy `read own profile` |
| Low | `workflow` column is nullable, so duplicate detection treats old rows as wildcard | `20261128090000_add_request_workflow.sql` |

### 4.2 Backend

| Sev | Finding | Evidence |
| --- | --- | --- |
| High | Unknown outbox exceptions dead-letter immediately instead of retrying | `WorkflowOutboxProcessor` / audit 2026-11-11 |
| High | Every authenticated request calls Supabase Auth; 30 s cache only | `AuthenticateSupabase` middleware |
| Medium | `sync` queue default can silently run jobs in the web process | deployment-dependent |
| Medium | Per-row subqueries and unbounded list queries in requests/notifications | `RequestRepository`, `NotificationController` |
| Medium | Initial passwords returned in responses and printed by CLI | `UserController`, `ProvisionBackroomUsers` |
| Medium | Approval tokens appear in NGINX access logs (path tokens) | `routes/api.php` + `nginx.conf` |
| Medium | Google API clients have no explicit timeout | `Integrations/GoogleSheets` |
| Low | `phpunit.xml` has no database config; suite is not uniform | `backend/phpunit.xml` |
| Low | Two identical route trees (`/v1` and unprefixed) double the route surface | `routes/api.php` |

### 4.3 Frontend

| Sev | Finding | Evidence |
| --- | --- | --- |
| High | Supabase refresh token kept in `localStorage` | `lib/supabase.ts` |
| High | Login Lottie animation loaded from CDN and blocked by CSP | `nginx.conf` CSP vs `SourceLottie` |
| Medium | Three styling systems (Tailwind, Stylex, Astryx) plus per-area class files | `lib/ui/*Classes.ts`, `components/ui` |
| Medium | No route-level code splitting beyond two lazy pages | `App.tsx` |
| Medium | 15 s polling of 3-4 endpoints per operator, no ETag/cache | `Overview.tsx` |
| Medium | Policy knowledge duplicated in client code | `lib/workflow.ts` |
| Medium | Lint does not enforce hooks or a11y rules | `.oxlintrc.json` |
| Low | Unused dependencies (`framer-motion` and `motion`, `qrcode.react` vs `jsqr`, `autoprefixer` with Tailwind 4) | `frontend/package.json` |
| Low | Stray committed artifacts (`otp-test-output.txt`, `cd`, `1`, `biome`) | `frontend/` root |

### 4.4 Operations

| Sev | Finding | Evidence |
| --- | --- | --- |
| High | Frontend served by two different builds (Cloudflare Pages and VM NGINX) | README release notes |
| Medium | Scheduler and worker health only checked at deploy time | `Jenkinsfile` |
| Medium | Cron/queue metrics not exported | no Prometheus/OTel |
| Low | `docker-compose.yml` has no worker service (only `scheduler`) | compose file |

## 5. What must not change

These are hard requirements from `AGENTS.md` and from the data contract:

1. PostgreSQL is the source of truth. No data loss, no destructive migration.
2. All nine status values stay: `PENDING`, `REQUESTED`, `REJECTED`, `REROUTED`,
   `ASSIGNED`, `DOCKING`, `DOCKED`, `CANCELLED` (+ legacy values only in history).
3. All four roles stay: `ops_pic`, `fte_ops`, `fte_mm`, `doc_officer`.
4. Workflow decisions, denial reasons and required remarks stay identical.
5. API response envelope stays: `{ message, errors }` on failure, `{ data, meta }`
   on lists, `X-Request-ID` header.
6. Idempotency keys on all mutating request routes stay.
7. SeaTalk callback signature scheme and Google Sheets trigger secret stay.
8. Supabase Auth stays the identity provider (no password migration).
9. Jenkins/CD targets stay until an approved cutover.

## 6. Migration risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Policy drift between PHP and TypeScript | Port `RequestWorkflowPolicy` to a shared TS package with a table-driven test built from `specs/workflow-decision-vectors.json` |
| Schema drift while both apps run | Both apps read/write the same tables; the rebuild never owns migrations until cutover; Prisma `db pull` only |
| Auth/session mismatch during rollout | Run the new API behind a separate hostname; keep the old API live; frontend switches by env flag |
| Realtime channel names break | Keep `notifications` table and channel names unchanged |
| Rollout breaks SeaTalk approvals | Keep the Laravel API as the callback owner until Phase 6 |
| Lost history of legacy status values | Freeze reporting queries on a view, not on raw status strings |

## 7. Recommended target stack

| Concern | Current | Target | Why |
| --- | --- | --- | --- |
| API | Laravel 12 | NestJS 11 + Fastify | one language, shared types with the UI |
| ORM | query builder + raw SQL | Prisma (read-only against the existing DB at first) | typed data layer, `db pull` keeps parity |
| Validation | Laravel FormRequest | class-validator DTOs + shared Zod contracts | single contract for API and UI |
| Auth | per-request Supabase call | JWT verification with Supabase JWKS (`jose`) + local profile cache | removes one network hop per request |
| Sessions in browser | `localStorage` token | `@supabase/ssr` httpOnly cookies via Next.js server | closes the High finding |
| Queue | Laravel `database` + `schedule:work` | BullMQ on the existing Redis | retries, backoff, dead-letter, dashboards |
| Scheduling | Laravel artisan cron | `@nestjs/schedule` cron jobs | one process model |
| Realtime | Supabase `postgres_changes` + polling | SSE endpoint from NestJS, polling fallback | one transport, no RLS coupling |
| Frontend | React SPA + Vite | Next.js 15 App Router | server rendering for dashboards, route splitting, cookie auth |
| UI | Tailwind + Radix + Astryx + Stylex | Tailwind 4 + shadcn/ui (Radix) | one system, fewer deps |
| Contracts | hand-written on both sides | `packages/contracts` Zod schemas | no policy duplication |
| Observability | Sentry + PostHog | Sentry + OpenTelemetry + pino | queue and DB timing |
| Tests | PHPUnit + Vitest + Playwright | Vitest + Supertest + Playwright | one toolchain |
