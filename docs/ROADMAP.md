# CareRoster — Phase 1 roadmap

Each stage ends with a working app, passing tests and a stage report.

## Stage 1 — Architecture ✅ (this delivery)
- Next.js 16 + TypeScript + Tailwind + shadcn/ui project
- Full Phase 1 database: 19 tables, enums, constraints, indexes
- RLS on every table; composite tenant FKs; audit and notification triggers
- RPCs: create organisation, conflict detection, allocate, respond, cancel
- Supabase Auth: sign up, sign in, email confirmation, password reset, sign out
- Organisation onboarding (RHF + Zod, server-validated)
- RBAC map; authenticated app shell (sidebar, top bar, organisation switcher, profile menu, unread count)
- 29 automated tests (18 database security, 11 unit)
- Live Supabase project (Sydney) with all 6 migrations applied; security and performance advisors reviewed

## Stage 2 — Core management ✅
- Organisation settings (edit details, logo upload to Supabase Storage with tenant-scoped storage policies)
- User management: invitation links (single-use, email-bound, 7-day expiry, hashed tokens), change role, suspend/restore, revoke invitations
- Participants: list (search, filter, status), create/edit/archive, details page, contacts, sensitive info panel, preferred workers
- Employees: list, create/edit/deactivate, details page, qualifications, certifications and training, screening and WWCC expiry indicators
- Reusable data table, breadcrumbs, confirmation dialogs, empty states
- Delivered: 44 automated tests (26 database security, 18 unit); migration 0007 applied to production

Not in Stage 2 (moved later): sending invitation emails automatically (needs SMTP and a
server-side email sender; links are copied and sent by the administrator for now), document
uploads for certificates.

## Stage 3 — Rostering ✅
- Shift create/edit/duplicate/cancel/delete-draft, with categories and statuses
- Recurring shifts (generate occurrences in the organisation's time zone; edit this one or the series)
- Allocation dialog showing live conflict warnings (`get_shift_conflicts`) and an admin override with reason
- Worker availability screens (weekly pattern, unavailable dates, leave requests and approval)
- FullCalendar: day/week/month views, filters (employee, participant, location, status), drag-and-drop with re-validation, list view, status colours, responsive
- Delivered: migrations 0008–0009 applied to production; 67 automated tests (44 database, 23 unit)
- Decisions: drafts can't have workers allocated until published; a repeating series is created as individual shifts that are edited one at a time (series-wide edit is not built); a series is capped at 366 shifts / one year

## Stage 4 — Dashboards and notifications ✅
- Administrator, coordinator and worker dashboards (live queries, no hard-coded numbers)
- Notification centre (list, mark one/all read, realtime unread badge and toast via Supabase Realtime)
- Worker "My shifts": offers, today, coming up, recent; accept/decline; shift detail with support info shown only once assigned/accepted
- Upcoming conflicts (`upcoming_conflicts`): allocated workers whose situation changed after allocation (e.g. leave approved later)
- Delivered: migration 0010 applied to production; 72 automated tests (49 database, 23 unit)
- Decisions: notifications are in-app only (no email/SMS yet); administrators see org totals and the audit trail, coordinators see conflicts and recent shift changes instead

## Stage 5 — Testing and hardening ✅
- CI on every push (GitHub Actions): typecheck, lint (incl. full jsx-a11y rules), 77 unit + database tests, production build, 36 public end-to-end tests (desktop + mobile, axe accessibility, no sideways scrolling, keyboard)
- RLS performance check on 50,000 seeded shifts; fixed a per-row policy cost (1,775 ms → 12 ms) in migration 0011
- Advisors: foreign-key indexes added (0012); remaining security notices are the intended RPC API (documented in SECURITY.md) plus leaked-password protection (dashboard setting)
- Docs: TESTING.md, release and rollback procedure in DEPLOYMENT.md
- Not done: signed-in end-to-end journeys are written but need a staging Supabase project to run

## Phase 2 — Workforce operations (see PHASE2_PLAN.md)

Inspection on 3 Dec 2026 found Phase 1 Stage 1 complete and Stages 2–4 outstanding, so
Phase 1 is being finished first. Phase 2 reuses the Phase 1 tables (shifts,
shift_assignments, notifications, audit_logs); it does not create parallel ones. Planned order:

1. Offers and assignment hardening: offer expiry, withdraw/reassign, clarification requests, row locks so two workers can't take one place (extends `assign_worker` / `respond_to_shift_offer`).
2. Attendance: `shift_attendance` + `attendance_exceptions`; clock-in/out through database functions; location captured only at the moment of a clock action and only with consent; coordinator corrections need a reason and are audited.
3. Checklists: templates by participant or shift category; responses that allow "not completed" and the participant's choice.
4. Progress notes: draft → submitted; submitted notes are immutable and changed only by amendments that keep the original.
5. Handovers and travel records with participant-scoped access.
6. Timesheets generated from attendance (actual time, not scheduled time), review and approval workflow; pay classification fields ready for SCHADS interpretation later. No payroll maths.
7. Worker mobile app screens, coordinator operations dashboard, notification preferences and reminders.
8. AI note assistant: off by default per organisation; names, NDIS numbers and contacts are replaced with placeholders before anything is sent; suggestions are shown separately and must be accepted by the worker; never submits.

## Explicitly out of Phase 1
Billing and subscriptions (schema is ready), NDIS price guide and claiming,
timesheets/payroll, progress notes, incident management, email/SMS/push
delivery (schema is ready), mobile apps.
