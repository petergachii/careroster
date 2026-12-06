# CareRoster — Architecture (Phase 1)

## 1. Requirements analysis

CareRoster is a multi-tenant SaaS for Australian NDIS providers. Phase 1 covers
organisations, users and roles, participants, employees, rostering (shifts,
allocation, availability, conflicts, recurrence, calendar), in-app
notifications and role-specific dashboards.

The requirements that shape the architecture most:

| Requirement | Architectural consequence |
|---|---|
| Provider A must never see Provider B's data | Tenant isolation enforced **in Postgres** (RLS + composite foreign keys), not in the app |
| Providers need their own roles | Custom roles holding named permissions, checked in the database (policies + RPC checks); the app reads the same permissions for UI |
| Sensitive participant information | Separate table with narrower access rules; never copied into audit logs |
| Conflict warnings; admin-only override with recorded reason | Allocation happens only through a database function that runs the checks atomically |
| Scheduling in the organisation's local time | Times stored as `timestamptz` (UTC); availability and display evaluated in the org's IANA time zone |
| Notifications now in-app, later email/SMS/push | Notifications written by DB triggers; `channel` + `delivered_at` columns ready for a delivery worker |
| Future billing / plans | `plan` and `plan_limits` on `organisations`; limits can be enforced in RPCs later |
| Audit important admin actions | Append-only `audit_logs` written by triggers, with optional reason |

### Assumptions I made (change these if wrong)
- A user can belong to several organisations (e.g. a worker employed by two providers). The UI has an organisation switcher.
- **Participants are archived, never hard-deleted**; employees are deactivated. Published shifts are cancelled; only drafts can be deleted.
- Only **administrators** can override conflicts (coordinators see the warnings and must fix them or escalate). This is one line to change if coordinators should be able to override.
- Support workers see a participant's **basic profile** if they have a live shift with them within 30 days back / 60 days ahead, and **sensitive information** only once they've been assigned or have accepted a shift within 7 days back / 14 days ahead.
- Organisation sign-up is self-service; staff join by invitation (Stage 2).

## 2. Stack

As specified: Next.js 16 (App Router, TypeScript), Tailwind CSS 4, shadcn/ui,
Supabase (Postgres, Auth, Storage), Zod, React Hook Form, FullCalendar
(Stage 3), Vercel, GitHub. No stack changes were needed.

Testing: **Vitest** + **PGlite** (Postgres compiled to WebAssembly). The
security tests run the real migration files in an in-process Postgres and act
as real `authenticated` users, so RLS is tested exactly as Supabase evaluates
it, with no external database and in about 3 seconds.

Notes on Next.js 16:
- `middleware.ts` is now `proxy.ts`.
- Cache Components are on: anything that reads the session renders inside a
  `<Suspense>` boundary. **No user-specific data is cached on the server.**

## 3. Application structure

```
src/
  proxy.ts                      session refresh + signed-out redirect (convenience only)
  app/
    (auth)/                     login, signup, forgot-password (+ server actions)
    auth/confirm/route.ts       email link landing (token_hash or PKCE code)
    reset-password/             set new password after recovery link
    onboarding/                 create organisation (RHF + Zod → RPC)
    (app)/                      authenticated shell: sidebar, top bar, pages
      dashboard/
  components/
    ui/                         shadcn/ui components
    app-shell/                  sidebar, top bar, nav config
  lib/
    supabase/                   server, browser and proxy clients
    auth/                       session (DAL), permissions (RBAC map)
    validation/                 Zod schemas shared by client and server
supabase/migrations/            schema, RLS, triggers, RPC (source of truth)
tests/db/                       PGlite harness + security tests
docs/                           this file, DATABASE, SECURITY, ROADMAP, DEPLOYMENT
```

### Request flow
1. `proxy.ts` refreshes the Supabase session cookie and redirects signed-out
   users to `/login`.
2. Server Components / Server Actions call `getSession()` (the data access
   layer), which verifies the user with Supabase Auth (`getUser()`) and loads
   memberships.
3. All queries run **as the signed-in user** with the publishable key, so
   Postgres RLS decides what is visible. There is no service-role key in the app.
4. Multi-step or security-critical writes (create organisation, allocate,
   respond to an offer, cancel) are Postgres functions (RPC) that check the
   caller's role themselves and run in one transaction.

### Where authorisation lives

| Layer | Purpose | Trust |
|---|---|---|
| `proxy.ts` | Redirect signed-out users | Convenience only |
| `lib/auth/permissions.ts` + `public.my_access()` | Hide UI the role can't use; fail fast in actions | Convenience only |
| Server actions | Validate input (Zod), call DB as the user | Input validation |
| **RLS policies + RPC role checks** | **Who can read/write which rows** | **Enforcement** |
| **Composite foreign keys** | Rows can't reference another tenant's rows | **Enforcement** |

## 4. Multi-tenancy model
Shared database, shared schema, `organisation_id` on every tenant-owned row.
This is the standard Supabase SaaS pattern, and it scales to thousands of
providers. Isolation rests on four things:

1. **RLS on every table**, default-deny, with policies that call
   `private.is_member(org)` and `private.has_permission(org, 'module.action')`
   (permissions come from the member's role; see section 6).
2. **Composite foreign keys** `(organisation_id, parent_id)`, so cross-tenant
   references are impossible at the schema level.
3. **Privileged writes through RPCs** that re-check the role.
4. **Automated tests** that try to read and write across tenants and must fail
   (see `tests/db/security.test.ts`).

## 5. Time zones
- All instants are stored as `timestamptz`.
- Each organisation has an IANA time zone (validated against `pg_timezone_names`).
- Weekly availability is stored as local wall-clock times. Conflict detection
  converts the shift into the org's local time and checks each local-day segment,
  so daylight-saving changes and overnight shifts are handled correctly.
- The UI formats every time in the organisation's zone, not the browser's (`src/lib/tz.ts`).
- The roster calendar runs in "floating" wall-clock time (FullCalendar `timeZone: "UTC"`): the
  server sends local times without an offset and receives local times back when a shift is
  dragged; Postgres converts them with `AT TIME ZONE <org zone>`. A coordinator in Perth
  rostering for a Sydney provider therefore sees and edits Sydney times.
- Recurring series are generated in SQL from local dates, so a 10:00 shift stays at 10:00 across
  daylight-saving changes (tested across 4 April 2027).

## 6. Roles and permissions (1.1.0)
- `permissions` is a global catalogue of 24 keys (`shifts.manage`, `participants.view_sensitive`, …). Only implemented modules have permissions; a module adds its keys in its own migration and grants them to each organisation's Administrator role.
- `roles` belong to an organisation. Three built-in roles (Administrator, Rostering coordinator, Support worker) are created for every organisation; custom roles choose a *base*: the manager workspace or the worker app. The base is kept in the legacy `organisation_memberships.role` column so older code keeps working.
- `role_permissions` links roles to keys; `role_change_events` records every change.
- The session loads the active membership's role name and permissions from `public.my_access()`; `can(session.active, key)` decides what to show. The database decides what is allowed.

## 10. Platform layer (1.2.0)
- `/platform` lives outside the `(app)` group with its own shell: a dark "CareRoster Platform" band, so it's never confused with an organisation's workspace.
- `lib/platform.ts` `requirePlatform(min)` 404s for non-platform users and redirects to `/platform/mfa` until the session is aal2. The database checks role and MFA again on every call.
- Organisation suspension reuses the membership status that every existing check already uses, so no access function had to change.
- Organisation hierarchy: Administrator = organisation superadmin; `lib/auth/role-templates.ts` seeds new roles through the existing `create_role` and `set_role_permissions`.
- **Support access (1.2.1):** `/platform/support/[id]?section=…`. A sticky banner (`support-banner.tsx`) shows the organisation, scope and minutes left. Sections are read through `platform_support_view`, never through the organisation's own tables or RLS, so support can't see anything outside the listed sections. Organisations see sessions at `/settings/platform-access`.
- **Migration Centre (1.2.2):** `/settings/migration`. The browser reads the file (`lib/migration/csv.ts`, `xlsx.ts` on top of `zip.ts`, no dependencies) and suggests a mapping (`mapping.ts`, rules in order with confidence). Server actions pass rows and decisions to the database functions in chunks; checking, duplicates, import, reconciliation and rollback all run in SQL so the rules can't be bypassed. `StepRunner` shows progress from the database's own counts and resumes if the page is reopened.
- **Document import (1.2.3):** `/settings/migration/documents`. `lib/migration/archive.ts` lists the ZIP (and reads `manifest.csv`); the database matches files and keeps the review state; `DocumentUploader` reads approved entries one by one, checks their bytes, uploads with `lib/upload.ts` (three at a time) and records each through `importDocument`, which re-checks the stored bytes on the server (`lib/documents-server.ts`). The chosen archive is kept in memory for the tab (`archive-store.ts`); after a reload the page asks for it again and compares its fingerprint.
- **Document preview (1.2.4):** `components/document-preview` (dialog, `pdf-view.tsx` with PDF.js, `image-view.tsx`) loaded on demand; `lib/document-preview/load.ts` for link and file loading; endpoint `/documents/[id]/preview`. PDF.js assets are copied to `public/pdfjs/<version>/` by `scripts/copy-pdfjs-assets.mjs` (predev/prebuild). See `docs/DOCUMENT_PREVIEW.md`.
- Plan for releases C–J: `docs/PLATFORM_PLAN.md`.

## 9. Houses (1.1.7)
- A house is a `service_location`. Teams and staffing requirements hang off it. Shifts stay in the one shift engine (`shifts.service_location_id`), and coverage is calculated from them, so attendance, notifications and reporting keep working.
- `/houses` and `/houses/[id]` (`src/app/(app)/houses`). Pure helpers are in `src/lib/houses.ts`.
- **House roster (1.1.8).** `/houses/[id]/roster`: a week view plus patterns.
  - A pattern is a `shift_recurrences` row with a template. Publishing creates normal shifts and assignments.
  - "This and future" splits the recurrence at the chosen shift.
  - "This shift only" is the normal shift edit.

## 8. Employee documents (1.1.5)
- **Upload path (1.1.9).**
  1. The browser checks type, size and the file's first bytes.
  2. It uploads straight to Supabase Storage with `XMLHttpRequest`, for real progress, using the user's own access token, so storage policies apply as before. `x-upsert: false` means files are never overwritten. This keeps 10 MB files off the 4.5 MB function body limit.
  3. `recordDocument` then runs on the server. It creates the draft through the RPC (which checks the stored file) and, **at the same time**, reads the first bytes through a signed URL. It compares them with the type implied by the extension, then submits if asked.
  4. On failure it removes the draft and the file. If a save is retried after a lost response, the existing record is finished instead of duplicated (`storage_path` is unique).
  5. Each upload logs `{"event":"document_upload", transfer_ms, server_ms, steps:{session,create,verify,submit}}` with no identifiers.
  6. UI stages are Check → Upload → Save → Done (`src/lib/upload.ts`, `documents/upload-form.tsx`).
- **Sharing.** `DocumentsWorkspace` (`src/app/(app)/documents/workspace.tsx`) is shared by the employee page (`/employees/[id]/documents`) and self-service (`/profile/documents`). Notifications link to `/documents/[id]`, which redirects to the right page.
- **Reuse.** Expiry monitoring, reminders and shift eligibility (next release) read the same tables. `document_categories.certification_kind` and `reminder_days` exist for that.

## 7. Location access (1.1.4)
- A membership is either organisation-wide (`scope_all`) or limited to locations in `membership_locations`. `my_access()` returns `location_ids` (null = all), held on the session as `locationIds`.
- Location-limited permissions filter rows in the database; the app only uses `locationIds` to trim choices (shift form locations, location pickers) and to hide actions the database would refuse.
- Future house-level features (house teams, house rosters, house managers) build on the same scope rather than adding a second permission system.

