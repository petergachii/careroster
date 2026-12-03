# CareRoster

Multi-tenant rostering and workforce management for Australian NDIS providers.
Built with Next.js 16, TypeScript, Tailwind CSS, shadcn/ui, Supabase (Postgres
+ Auth) and Vercel.

**Status:** Phase 1, Stage 1 (architecture) is complete. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Quick start
```bash
cp .env.example .env.local   # add your Supabase URL and publishable key
npm install
npm run dev
```
Apply the database migrations first. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | All tests: unit + database security (runs Postgres in-process, no setup) |
| `npm run db:test` | Database security tests only |
| `npm run typecheck` / `npm run lint` | Static checks (lint includes accessibility rules) |
| `npm run db:perf` | RLS performance check on ~50,000 seeded shifts |
| `npm run e2e` | Public end-to-end tests, desktop and mobile (run `npm run build` first) |
| `npm run e2e:journeys` | Signed-in journeys (staging only; see `e2e/journeys.spec.ts`) |

## How it's built
- **Tenant isolation lives in the database.** Every table has Row Level
  Security; children reference parents with composite `(organisation_id, id)`
  foreign keys; privileged operations are Postgres functions that check the
  caller's role. The app holds no service-role key.
- **Roles:** administrator, rostering coordinator, support worker. Enforced by
  RLS and mirrored in `src/lib/auth/permissions.ts` for the UI.
- **Allocation** goes through `assign_worker()`, which runs conflict detection
  (overlaps, availability in local time, leave, screening status). Conflicts
  block the save; administrators can override with a recorded reason.
- **Notifications and audit logs** are written by database triggers, so they
  can't be bypassed or forgotten by application code.

## Documentation
- [Architecture](docs/ARCHITECTURE.md): requirements analysis, structure, request flow, multi-tenancy, time zones
- [Database](docs/DATABASE.md): ER diagram, tables, constraints, indexes
- [Security](docs/SECURITY.md): controls, tests, known risks
- [Roadmap](docs/ROADMAP.md): stages and scope
- [Deployment](docs/DEPLOYMENT.md): Supabase, Vercel, local setup, release and rollback
- [Testing](docs/TESTING.md): what is tested, how to run it, performance results

## Project layout
```
src/app            routes (auth, onboarding, authenticated app)
src/components     shadcn/ui components and app shell
src/lib            Supabase clients, session/permissions, Zod schemas
supabase/migrations  schema, RLS, triggers, RPC
tests/db           PGlite harness + security tests
```
