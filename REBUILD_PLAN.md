# SOC5 Outbound - Rebuild Plan (NestJS + Next.js)

This plan rebuilds the system in its own project folder, `rebuild/` at the repo
root, while the Laravel/React system keeps running. The rebuild folder is its
own git repository with its own lockfile and `node_modules`; the source repo
ignores it and does not build it.

Each phase has a goal, exact steps, a check, and a rollback.

Rules for every phase:

- The new app runs beside the old app. Nothing in the old folders changes.
- Run commands inside `rebuild/` unless a step says otherwise.
- The database schema is owned by `supabase/migrations` until Phase 8.
- Each phase ends with a check that you can run again at any time.
- No production deploy without human approval.

---

## Phase 0 - Baseline and safety net

**Goal:** know exactly what the old system does before you replace it.

1. Record the live schema. Run this in the rebuild project:
   ```bash
   mkdir -p baseline
   pg_dump --schema-only --no-owner "$DATABASE_URL" > baseline/schema.sql
   pg_dump --data-only --table=public.clusters --table=public.user_imports "$DATABASE_URL" > baseline/seed.sql
   ```
2. Record row counts and status distribution:
   ```sql
   select status, count(*) from requests group by 1 order by 2 desc;
   select count(*) from requests where workflow is null;
   select count(*) from profiles where is_active;
   ```
3. Capture 30 days of slow query samples (`pg_stat_statements`) for the
   dashboard endpoints.
4. Copy `specs/workflow-decision-vectors.json` from the source repo into
   `packages/contracts/src/workflow/vectors.json`. These vectors become the
   parity test for both implementations.
5. Export the current API contract. Run this in `backend/`:
   `php artisan route:list --json > ../rebuild/baseline/routes.json`.

**Check:** the five commands above produce files. No check against the new code yet.
**Rollback:** delete `baseline/`.

---

## Phase 1 - Monorepo foundation

**Goal:** one repository layout, one toolchain, one env contract.

1. Create the workspace:
   ```text
   rebuild/
     package.json          npm workspaces: apps/api, apps/web, packages/contracts
     apps/api              NestJS
     apps/web              Next.js
     packages/contracts    Zod schemas + workflow policy + vectors
   ```
2. Install Node 22 LTS and npm 10+ (the current machine has Node 24; both work).
3. Put every shared schema in `packages/contracts`. The API and the UI import
   the same Zod object. This removes the current PHP/TS duplication.
4. Add `packages/contracts/src/workflow/policy.ts`: a direct port of
   `backend/app/Features/Requests/RequestWorkflowPolicy.php`. Keep the denial
   reason strings identical.
5. Add a table-driven test that reads `vectors.json`.
6. Add CI jobs: `npm run lint`, `npm run typecheck`, `npm test`,
   `npm run build` per workspace.

**Check:** `npm test -w packages/contracts` passes all vectors.
**Rollback:** no runtime change; delete the workspace.

---

## Phase 2 - API skeleton and auth

**Goal:** a NestJS API that authenticates a real Supabase user and answers health.

1. Create the Nest app with Fastify:
   ```bash
   npm create @nestjs/cli@latest apps/api -- --package-manager npm --skip-git
   ```
   Use the files already in `apps/api` as the reference implementation.
2. Add `PrismaService`. Run `npx prisma db pull` against a **read replica or
   staging** database. Never point it at production for writes.
3. Add `SupabaseAuthGuard`:
   - Read `Authorization: Bearer <jwt>`, or the `sb-access-token` httpOnly cookie.
   - Verify with the Supabase JWKS (`https://<project>.supabase.co/auth/v1/.well-known/jwks.json`), cached for 10 minutes.
   - Load the active profile from `profiles`, cache for 30 s in Redis.
   - Return 401 for a bad token, 403 for an inactive profile, 503 when the JWKS is unreachable.
4. Port `X-View-Role` handling. Only `admin` profiles may set it. Deny the rest.
5. Add global pieces: `X-Request-ID` middleware, exception filter that returns
   `{ message, errors }`, rate limits (`@nestjs/throttler`), security headers.
6. Add `GET /api/v1/health` and `GET /up` (same answer as Laravel `/up`).
7. Add Swagger at `/api/docs` from the DTOs.

**Check:** `npm run start:dev -w apps/api` starts, `GET /up` returns 200,
`GET /api/v1/auth/me` with a real token returns the profile.
**Rollback:** stop the process. The old API is untouched.

---

## Phase 3 - Request workflow port (the core)

**Goal:** the request lifecycle behaves exactly like the Laravel version.

1. Port the nine actions in this order: `create`, `edit`, `approve`,
   `reject-ops`, `reject-mm`, `cancel`, `assign-truck`, `mark-docked`,
   `reassign-driver`, then `update-linehaul-trip`.
2. For each action, keep the same transaction shape:
   - `SELECT ... FOR UPDATE` on the request row.
   - Apply the policy.
   - Insert `request_events` row with `correlation_id`.
   - Update the request.
   - Insert `workflow_outbox` intents (notification, SeaTalk, Google Sheets).
3. Implement idempotency as a Nest interceptor backed by `idempotency_keys`
   with the same TTL and the same `Idempotency-Key` header.
4. Port the reads: `GET /requests`, `/requests/queue` (opaque cursor on
   `(created_at, id)`), `/requests/status-counts`, `/requests/summary`,
   `/requests/{id}`, `/requests/{id}/events`.
   The queue contract lives in `packages/contracts/src/request-queue.ts`:
   role scopes, `created_at DESC, id DESC`, limit 1..100, and no 12 hour window
   or search. `tools/laravel-queue-parity.mjs` reads it from the Laravel source
   and the test fails when the two drift:
   `node tools/laravel-queue-parity.mjs > packages/contracts/src/fixtures/laravel-request-queue.contract.json`.
5. Keep response shapes byte-compatible. Use the old app as the reference with
   a contract test: record real responses as fixtures, assert the new API
   returns the same JSON.
6. Add role tests: the full matrix from `RequestAuthorizationMatrixTest.php`.
7. Port the list contract exactly: the status rank order
   (`CANCELLED` first, `DOCKED` last), `created_at DESC`, `id DESC`, the accepted
   sort columns, the `asc`/`desc` defaults, and the search over every text
   column. `packages/contracts/src/request-list.ts` holds the contract and
   `tools/laravel-parity.mjs` reads it from the Laravel source. The test
   compares the two and fails when they drift.
   Check it again after any change to the Laravel list:
   `node tools/laravel-parity.mjs > packages/contracts/src/fixtures/laravel-request-list.contract.json`.

**Check:** the contract test and the role matrix pass. Compare a live request
between the two APIs on staging and diff the JSON.
**Rollback:** route traffic back to Laravel. Both apps share the same tables, so
no data migration is needed.

---

## Phase 4 - Remaining API modules

**Goal:** every current endpoint exists.

1. `users`: list, create, update, disable, enable, reset-password. Fix the known
   issue: reset-password is admin-only, and the initial password is returned
   once with `Cache-Control: no-store`.
2. `notifications`: list, read, read-all, read-request. Add the missing
   `(user_id, created_at desc)` and `(target_role, created_at desc)` indexes.
3. `clusters` and `config/cluster-mappings`: search with escaped `ILIKE`.
4. `kpi` and `dispatch`: use SQL views so reporting does not depend on status
   strings in code.
5. `admin`: audit events, directory health, SeaTalk health, access requests.
6. `access-requests`: public submit with a 3-per-10-minutes limit; fix the
   notification flood by writing one deduplicated notification per reviewer.
7. `outbox` status endpoint for operators.

**Check:** route-by-route comparison against `baseline/routes.json`.
Every old route has a new route, or a written reason why it is gone.
**Rollback:** drop the modules.

---

## Phase 5 - Integrations and background work

**Goal:** side effects are durable and retried in one place.

1. Move the outbox worker to BullMQ on the existing Redis:
   - One queue per handler: `notifications`, `seatalk`, `google-sheets`.
   - Retry with exponential backoff, 5 attempts, then dead-letter.
   - Add the missing rule: unknown errors retry, only classified errors
     dead-letter.
2. Port `SeaTalkClient`, `SeaTalkTokenProvider`, `SeaTalkCallbackSignature`.
   Keep the same HMAC and token-in-path behaviour.
3. Port the Google Sheets sync jobs as BullMQ repeatable jobs.
4. Port the 15 console commands as `@nestjs/schedule` cron jobs and CLI
   scripts (`npm run cli -- outbox:status`).
5. Move the two Supabase Edge Functions into the API as `POST
   /api/v1/integrations/clusters/sync` and `.../intraday/sync`. Keep the shared
   secret and the source allow-list. This removes one deploy surface.
6. Add retention jobs for outbox rows, callback events, notifications and
   idempotency keys.

**Check:** run a request through every action on staging. Confirm SeaTalk,
Sheets and notification rows in the outbox reach `COMPLETED`. Kill Redis during
a run and confirm the row retries instead of dead-lettering.
**Rollback:** old Laravel worker keeps running.

---

## Phase 6 - Next.js frontend

**Goal:** full feature parity, cookie-based auth, one styling system.

1. Create the app:
   ```bash
   npx create-next-app@latest apps/web --ts --tailwind --app --eslint --src-dir
   ```
2. Add `@supabase/ssr`. Replace `localStorage` tokens with httpOnly cookies set
   in a Route Handler and refreshed in `middleware.ts`. This closes the High
   finding.
3. Build the shell: `app/(app)/layout.tsx` with the sidebar and role switcher.
   Keep the same 11 routes: `/dashboard`, `/outbound/lh-request`,
   `/midmile/truck-request`, `/docking`, `/kpi`, `/users`,
   `/config/cluster-mapping`, `/admin/audit`, `/admin/directory`,
   `/admin/seatalk`, `/admin/access-requests`.
4. Render dashboards on the server with Server Components and `fetch` revalidate.
   Use TanStack Query only for mutations and live tables. Keep the 15 s refresh
   but make it `staleTime`-aware and pause it in hidden tabs.
5. Tables: one `<RequestsTable>` client component for outbound, midmile and
   docking. Props select columns and actions. This replaces the duplicated
   tables in `OutboundRequests`, `MidmileRequests` and `DockingConfirmation`.
6. Client action gating: import the shared policy from `packages/contracts`.
   Delete the hand-written `workflow.ts`.
7. Use shadcn/ui only. Remove `@astryxdesign/*`, `@stylexjs/stylex`, and the
   duplicate motion libraries.
8. Serve the Lottie file from `/public`, never from a CDN.
9. Print label and CSV export move to small client components.

**Check:** `npm run build -w apps/web` passes. Playwright smoke tests for login,
create request, approve, assign truck, mark docked pass against the new API.
**Rollback:** the old SPA stays on Cloudflare Pages.

---

## Phase 7 - Realtime, caching and performance

**Goal:** remove measurable load, not assumed load.

1. Measure first: p50/p95/p99 for `/requests`, `/requests/summary`,
   `/dispatch/intraday` under the existing k6 script.
2. Replace Supabase `postgres_changes` with `GET /api/v1/events/stream` (SSE)
   built on Postgres `LISTEN/NOTIFY`. Notifications stay the only realtime table.
3. Add Redis caching for `status-counts`, `kpi/summary` and cluster search, with
   explicit invalidation on workflow writes. 30-60 s TTL.
4. Add ETag + `If-None-Match` on list endpoints.
5. Add OpenTelemetry traces (HTTP -> SQL -> queue) and pino JSON logs with
   `request_id`, `actor_role`, `route`. No tokens, no PII.
6. Re-run k6 and write the result into `docs/`. Keep a change only if the
   number improved.

**Check:** before/after latency table, and no regression in correctness tests.
**Rollback:** feature flags `REALTIME_MODE=poll|sse`, `CACHE_ENABLED=false`.

---

## Phase 8 - Cutover

**Goal:** switch traffic with a tested rollback.

1. Freeze migrations in `supabase/migrations`. The new app owns no schema yet.
2. Deploy the new API to a new host (`api2.soc5outboundops.app`). Keep the old one.
3. Run both apps against the same database for one week in shadow mode: the
   frontend sends read traffic to the new API and writes to the old one, then
   compare. See `docs/shadow-mode.md`.
4. Switch writes to the new API in one release. Keep the old API read-only.
5. Switch the frontend hostname in one release.
6. Wait one week. Then archive the Laravel app and the old SPA.
7. Consolidate migrations into a single Prisma baseline:
   `npx prisma migrate diff --from-schema-datasource --to-schema-datamodel prisma/schema.prisma --script`.
   Review it by hand. Apply with human approval only.

**Check:** smoke tests (`/up`, login, one create, one approve, one dock), Sentry
error rate flat, p95 not worse.
**Rollback:** flip the DNS/hostname and the frontend env back. Both databases are
the same database, so no data restore is needed.

---

## Phase 9 - Cleanup (after cutover)

1. Delete retired docs and scripts.
2. Remove the duplicate route tree and every unversioned alias.
3. Drop dead tables and columns with an approved migration.
4. Keep `docs/agents/*` process documents; update the stack section in
   `README.md`.

---

## Order of work and effort

| Phase | Depends on | Relative effort |
| --- | --- | --- |
| 0 Baseline | - | 1 day |
| 1 Contracts | 0 | 2 days |
| 2 API skeleton + auth | 1 | 3 days |
| 3 Request workflow | 2 | 6 days |
| 4 Other modules | 3 | 6 days |
| 5 Integrations + queue | 3 | 5 days |
| 6 Frontend | 3 | 10 days |
| 7 Performance | 5, 6 | 3 days |
| 8 Cutover | all | 2 days + 1 week shadow |
| 9 Cleanup | 8 | 2 days |
