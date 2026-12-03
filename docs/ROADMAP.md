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

## Stage 2 — Core management
- Organisation settings (edit details, logo upload to Supabase Storage with tenant-scoped storage policies)
- User management: invite by email with role, change role, suspend
- Participants: list (search, filter, status), create/edit/archive, details page, contacts, sensitive info panel, preferred workers
- Employees: list, create/edit/deactivate, details page, qualifications, certifications and training, screening and WWCC expiry indicators
- Reusable data table, breadcrumbs, confirmation dialogs, empty states

## Stage 3 — Rostering
- Shift create/edit/duplicate/cancel/delete-draft, with categories and statuses
- Recurring shifts (generate occurrences in the organisation's time zone; edit this one or the series)
- Allocation dialog showing live conflict warnings (`get_shift_conflicts`) and an admin override with reason
- Worker availability screens (weekly pattern, unavailable dates, leave requests and approval)
- FullCalendar: day/week/month views, filters (employee, participant, location, status), drag-and-drop with re-validation, list view, status colours, responsive

## Stage 4 — Dashboards and notifications
- Administrator, coordinator and worker dashboards (live queries, no hard-coded numbers)
- Notification centre (list, mark read, realtime badge via Supabase Realtime)
- Worker "My shifts": accept/decline offers

## Stage 5 — Testing and hardening
- Extend DB tests to Stage 2–4 features; add Playwright end-to-end tests for core flows
- Responsive and accessibility pass (keyboard, contrast, screen reader labels)
- Performance check of RLS (`explain analyze` on large seeded data)
- Supabase security and performance advisors clean
- Final deployment, security and testing documentation

## Explicitly out of Phase 1
Billing and subscriptions (schema is ready), NDIS price guide and claiming,
timesheets/payroll, progress notes, incident management, email/SMS/push
delivery (schema is ready), mobile apps.
