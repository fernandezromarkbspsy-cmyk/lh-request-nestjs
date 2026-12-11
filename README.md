# SOC5 Outbound - Rebuild (NestJS + Next.js)

This project is a separate rebuild of the SOC5 Outbound portal. It has its own
folder, its own git repository, its own lockfile and its own `node_modules`.
The source repo does not track it and does not build it. It does not change the
Laravel or React code, the database, or the deployment pipeline.

The only inputs it takes from the source repo are read-only: the workflow
vectors and the database schema. To move the project to its own machine or
remote, copy this folder as a whole; nothing outside it is needed.

Read first:

- [`AUDIT.md`](AUDIT.md) - full audit of the current repository, findings, and the
  target stack with reasons.
- [`REBUILD_PLAN.md`](REBUILD_PLAN.md) - the phase-by-phase rebuild process with
  commands, checks, and rollbacks.

## What is in this folder

```text
rebuild/                       (its own git repository)
  AUDIT.md                     audit and stack recommendations
  REBUILD_PLAN.md              phases 0-9, step by step
  package.json                 npm workspaces
  apps/api/                    NestJS 11 + Fastify API
  apps/web/                    Next.js 15 App Router frontend
  packages/contracts/          shared Zod schemas, domain types, workflow policy
```

`packages/contracts` is the key change. The current system has the workflow
policy twice: once in PHP (`RequestWorkflowPolicy`) and once in TypeScript
(`lib/workflow.ts`). The rebuild has one implementation, tested against
`specs/workflow-decision-vectors.json` (12 named cases) and the full
4 roles x 8 statuses x 9 actions matrix (300 cases).

## What works now

| Area | State |
| --- | --- |
| Shared workflow policy | Ported, 300 vector and matrix tests pass |
| API skeleton | NestJS 11 + Fastify, global prefix `/api/v1`, Swagger at `/api/docs` |
| Auth | Supabase JWKS verification with `jose`, 30 s profile cache, `X-View-Role` limited to `ops_pic` |
| Request workflow | create, edit, approve, reject-ops, reject-mm, cancel, assign-truck, mark-docked, reassign-driver, update-linehaul-trip, bulk-approve |
| Reads | `requests`, `requests/queue`, `requests/status-counts`, `requests/summary`, `requests/:id`, `requests/:id/events` |
| List contract | Same order as Laravel (status rank, `created_at` DESC, `id` DESC), same sort columns, same 33-column search, tested against a copy of the Laravel contract |
| Queue contract | Same role scopes, no 12 hour window, business-date window, `(created_at, id)` keyset cursor, tested on PostgreSQL |
| Response shape | Request and request-event rows use the Laravel column names (`request_timestamp`, `dock_no`, `truck_size`, `driver_id`, ...), mapped in `apps/api/src/requests/request-shape.ts` |
| Other modules | notifications, clusters, cluster mappings, KPI, intraday dispatch, users, admin views |
| Idempotency | `Idempotency-Key` interceptor backed by `idempotency_keys` |
| Outbox | writes `workflow_outbox` rows inside the request transaction |
| Frontend | 11 routes with the same paths, cookie session, TanStack Query, Tailwind 4 |
| Database | Prisma schema mirrors the live tables; Laravel still owns migrations |
| Checks | `contracts` tests, API typecheck and build, web production build all pass |

## What is not done yet

These are planned in `REBUILD_PLAN.md` and are not in this seed:

- SeaTalk OAuth login, QR login, backroom password flows (Phase 4)
- SeaTalk Approval Center client and callback signature checks (Phase 5)
- Google Sheets sync jobs and the two Supabase Edge Functions (Phase 5)
- BullMQ workers, cron jobs, retention jobs (Phase 5)
- SSE realtime stream and Redis caching (Phase 7)
- Playwright end-to-end tests and the shadow-traffic comparison (Phase 8)

## Run it locally

Requirements: Node 22 or newer, npm 10 or newer, a Supabase project, and a
PostgreSQL connection string.

```bash
cd rebuild
cp .env.example .env          # fill in the values
npm install
npm run build -w packages/contracts
npm run prisma:generate -w apps/api
npm run dev:api               # http://localhost:3000/up
npm run dev:web               # http://localhost:3001
```

Use a staging database or read replica first. The API writes real rows through
the existing tables.

Health checks:

```bash
curl -s http://localhost:3000/up
curl -s -o /dev/null -w "%{http_code}" http://localhost:3001/login
```

## Checks

```bash
cd rebuild
npm test -w packages/contracts    # 300 workflow cases
npm run typecheck -w apps/api
npm run build -w apps/api
npm run build -w apps/web
```

## Main API route map

All routes are under `/api/v1`. The old unversioned aliases are intentionally
not rebuilt; clients should use `/api/v1` (see `docs/architecture/api_rules.md`).

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/up` | public |
| GET | `/auth/status` | public |
| GET | `/auth/me` | any active profile |
| GET | `/requests` | all four roles |
| GET | `/requests/queue` | role-scoped |
| GET | `/requests/status-counts` | all four roles |
| GET | `/requests/summary` | all four roles |
| GET | `/requests/:id`, `/requests/:id/events` | all four roles |
| POST | `/requests` | `ops_pic`, `fte_ops` |
| PUT | `/requests/:id` | `fte_ops`, `fte_mm` + remarks |
| POST | `/requests/:id/:action` | by policy |
| POST | `/requests/bulk-approve` | `fte_ops` |
| GET/PATCH | `/notifications`, `/notifications/:id/read`, `/notifications/read-all` | own rows |
| GET | `/clusters`, `/config/cluster-mappings` | any active profile |
| GET | `/kpi/summary`, `/dispatch/intraday` | any active profile |
| GET/POST/PUT/PATCH | `/users...` | admin-only for writes (`ops_pic`) |
| GET | `/admin/*` | `ops_pic` |

## Notes on behaviour kept on purpose

- Status values, role names, denial reasons and required remarks are unchanged.
- Mutations lock the request row with `SELECT ... FOR UPDATE` and write the
  request row, `request_events` row and `workflow_outbox` rows in one transaction.
- Business dates use Asia/Manila, never the server time zone.
- The list view keeps the 12-hour window and the rule that `fte_mm` and
  `doc_officer` see `PENDING` and `REROUTED` together.
- Errors use `{ message, errors? }` and every response carries `X-Request-ID`.
