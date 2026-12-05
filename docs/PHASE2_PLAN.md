# CareRoster — Phase 2 assessment and plan

Stage 0 audit of the repository on 3 Dec 2026 (after Phase 1 Stage 5, commit `a7f36a1`):
12 migrations, 20 tables, 77 automated tests, 36 public end-to-end tests, CI on every push.

## 1. What can be reused as is

| Existing | Used by Phase 2 for |
|---|---|
| `shifts`, `shift_assignments`, `shift_participants` | Attendance, checklists, notes, handovers, travel and timesheets all hang off a shift + assignment. No parallel "shift_offers" table: offers already live in `shift_assignments` (`offered → accepted/declined`). |
| `shift_status` enum | Already has `in_progress` and `completed` (unused so far); `sync_shift_status` already leaves those states alone. |
| `get_shift_conflicts`, `suggest_workers` | Hard restrictions for recommendations already exist: inactive worker, screening not cleared/expired, overlapping shift, outside availability, leave, unavailability. |
| `participant_preferred_workers` | Soft preference in recommendations. |
| `participant_sensitive_info` + `worker_can_view_participant_sensitive` | The access rule for instructions, risks and alerts (only assigned/accepted workers, ±7/14 days). |
| `employee_certifications` (`kind`, `expires_on`) | Required-credential checks per support type. |
| `notifications` (+ `notification_channel` already has email/sms/push), Realtime bell | All new notification kinds. |
| `audit_logs` trigger with sensitive-field redaction | Generic change history for every new table. |
| `private.*` helpers, composite `(organisation_id, id)` FKs, RPC-only writes, PGlite test harness, CI | Same patterns for every new table. |
| UI: `ShiftCard`, dashboard widgets, `StatusBadge`, form components, mobile list calendar | Worker app, operations dashboard, queues. |

## 2. What needs modification

1. **Shift categories are a hard-coded enum** (`shift_category`). Phase 2 needs configurable support types (checklists, required qualifications, documentation rules, staffing ratio, billable/travel rules). Plan: new `support_types` table per organisation, seeded from the 10 existing categories; `shifts.support_type_id` added (nullable, backfilled). The enum column stays for now and is set from the support type, so nothing that reads it breaks.
2. **Shift location is free text** (`location_name`, address). Add `service_locations` and a nullable `shifts.service_location_id`; keep the text fields as the "address for this shift".
3. **No contact person on a shift.** Add `shifts.contact_user_id` (coordinator responsible), defaulting to the creator.
4. **`suggest_workers`** returns conflicts only; it needs required qualifications, continuity, travel and fatigue signals with explanations (Stage 10).
5. **Notification types** are an enum with 6 values; Phase 2 adds about 12. Adding enum values must be in its own migration (Postgres can't use a new enum value in the same transaction).
6. **Worker navigation** is the desktop sidebar in a drawer on mobile. Workers need a bottom tab bar and a profile page.
7. **Participant profile** has three free-text sensitive fields. Phase 2 needs pinned alerts (with severity), worker instructions, communication and support preferences, and goals (used by progress notes).

## 3. New database structures

All are organisation-owned, use composite FKs to their parents, RLS default-deny, writes through `SECURITY DEFINER` functions where a rule must hold, audit trigger, `updated_at` trigger.

| Stage | Tables | Notes |
|---|---|---|
| 1 Foundations | `support_types`, `support_type_requirements`, `service_locations`, `employee_locations`, `participant_locations`, `shift_events`, `participant_alerts`, `participant_goals` | + columns: `shifts.support_type_id`, `shifts.service_location_id`, `shifts.contact_user_id`; `participant_sensitive_info.worker_instructions`, `.communication_preferences`, `.support_preferences` |
| 2 Attendance | `shift_attendance` (one per assignment), `attendance_corrections` (append-only), `attendance_exceptions` | RPCs `clock_in`, `clock_out`, `correct_attendance`, `record_attendance_exception`; server timestamps; idempotency key per request |
| 3 Checklists | `checklist_templates`, `checklist_template_items`, `shift_checklists` (snapshot at start), `checklist_responses` | Item statuses: completed, not completed, not applicable, participant declined, unable to complete; explanation required where configured |
| 4 Progress notes | `note_sections` (configurable per org/support type), `progress_notes`, `progress_note_amendments` | Draft → submitted → (returned → resubmitted) → approved; submitted content immutable (trigger); amendments keep the original |
| 1.1.0 Custom roles and permissions | ✅ migration 0019; roles, permission matrix, preview, history; all access rules and functions use permissions; escalation guards; 36 new tests (153 total). Next: 1.1.1 location and participant scopes, 1.1.2 invitation email delivery |
| 1.1.1 Invitation routing fix (P0) | ✅ migration 0020; invited staff go to their invitation, never organisation set-up; 14 new tests |
| 5 Handovers | `handovers`, `handover_acknowledgements` | Participant-scoped access |
| 6 Travel | `travel_records`, `travel_rules` (effective-dated, per category) | Addresses never auto-filled from participant records |
| 7 Timesheets | `timesheets`, `timesheet_entries`, `pay_rules` (effective-dated, not applied to pay yet) | Generated from attendance; unique per employee+period; approval locks entries |
| 8 Operations | `operational_exceptions` (dedupe key), `notification_preferences` | Scheduled detection (missed clock-in, unfilled soon, overdue notes) via `pg_cron` calling SQL functions — no service-role key in the app |
| 9 Locations | `organisation_memberships.location_scope uuid[]` (null = all) | See section 6 |

Not created: `shift_offers` (exists as `shift_assignments`), `workflow_rules` (deferred until real rules exist; configuration lives on support types and pay/travel rules).

## 4. Shift lifecycle design

- `shifts.status` keeps the **staffing and execution** state: draft → open/offered/declined → assigned/accepted → **in_progress** (first clock-in) → **completed** (all allocated workers clocked out or closed by a coordinator), or cancelled.
- **Documentation and timesheet stages are derived**, not stored as more shift statuses: "notes submitted", "reviewed", "timesheet approved" come from `progress_notes` and `timesheet_entries`. This avoids two sources of truth.
- `shift_events` is an append-only timeline (event, actor, time, details) written only by database functions and triggers. `audit_logs` stays the administrator's raw change log; `shift_events` is the readable operational history shown on the shift.
- Every transition is validated in the database function that performs it.

## 5. Security and privacy risks

| Risk | Mitigation |
|---|---|
| Location evidence becomes tracking | Captured only inside `clock_in`/`clock_out`, only if the organisation enables it and the worker consents on the device; stored as one point with accuracy; never polled. Retention setting. |
| Progress notes and handovers contain health information | Read: author, managers, and workers with *sensitive* access to that participant (handovers only). Notes are not visible to other workers by default. |
| Notifications leaking details | Titles/bodies contain shift title and time only, never participant health details (current behaviour, kept). |
| AI note assistant | Off by default per organisation; no provider configured → interface shows "not available"; no participant data leaves the system. Before enabling: privacy impact assessment, Australian data residency, redaction of names/NDIS numbers/contacts, worker must accept each suggestion, original text kept. |
| Location-scoped coordinators | Highest-risk change (touches most policies). Designed below; implemented in one reviewed migration with tests for every table. |
| Duplicate/concurrent submissions | Unique constraints (one attendance per assignment; one timesheet per employee+period; one entry per attendance), `for update` row locks in RPCs, client idempotency keys. |
| Previews share the production database | Additive, backward-compatible migrations only; applied just before merge; recommend a staging project. |

## 6. Service-location permission design (built in 1.1.4)

> Built differently from the first sketch below: scope lives in `scope_all` + `membership_locations` rather than a `uuid[]` column, applies per permission (15 location-scoped keys) rather than per role, and is described in SECURITY.md → Location access.


- `service_locations` belong to an organisation. Employees and participants can belong to several locations.
- `organisation_memberships.location_scope uuid[]`: `null` = organisation-wide (default; all existing users), otherwise the coordinator's locations. Administrators are always organisation-wide.
- One helper decides management access everywhere: `private.can_manage(org, location)` = organisation-wide manager, or coordinator whose scope contains `location`. Records with no location are visible only to organisation-wide managers.
- **From Stage 1, every new Phase 2 policy calls `can_manage`** (initially equivalent to `is_manager`). Stage 9 then changes the helper and the existing Phase 1 policies in one migration, rather than retrofitting each module.
- Organisation-level isolation is untouched: every rule still starts from the organisation.
- Location selector: a cookie-held filter in the UI for organisation-wide users; scoped coordinators see only their locations. The selector is a convenience filter; the database enforces the scope.

## 7. Dependencies and order

```
support types ─┬─> checklists ─┐
               ├─> progress notes ──> AI assistant (interface only)
               └─> recommendations
attendance ──┬─> lifecycle (in_progress/completed)
             ├─> timesheets <── travel
             └─> operations dashboard / exceptions <── notes, handovers, timesheets
locations (tables early, scoping late)
```

Adjusted order (reason: support types and location tables are dependencies of later modules, so they come first; operations and recommendations need the data the other modules create):

1. **Foundations + mobile worker experience** — support types, location tables, shift events, participant alerts/instructions/goals, shift contact, worker bottom navigation, profile, richer worker dashboard and shift detail
2. **Attendance** — clock in/out, exceptions, corrections, lifecycle in_progress/completed
3. **Checklists**
4. **Progress notes** (+ AI assistant interface, not operational)
5. **Handovers**
6. **Travel**
7. **Timesheets** and approvals, CSV export
8. **Operations dashboard**, exception queues, scheduled detection, reminders, notification preferences
9. **Location-scoped permissions** and location selector
10. **Recommendations** and exception prioritisation
11. **Integration testing and hardening** (signed-in end-to-end journeys need a staging project)

## 8. Working method

Each stage: branch → migrations (additive) → database tests → UI → `npm test`, typecheck, lint, build, e2e → CI green → apply migrations to Supabase → merge to `main` → verify production → report.
A feature counts as done only when its tables, policies, database functions, validation, error handling and UI all work together and are tested.

## 9. Progress

| Stage | Status |
|---|---|
| 0 Assessment | ✅ this document |
| 1 Foundations + mobile worker experience (v1.0.6) | ✅ migration 0013; support types and locations settings; shift support type/location/contact; participant alerts, goals, instructions and preferences; shift history; worker bottom tab bar, profile page, richer dashboard and shift page; 11 new database tests (88 total). Not yet: outstanding-notes and timesheet counts on the worker dashboard (they arrive with those modules) |
| 2 Attendance (v1.0.7) | ✅ migrations 0014–0015; clock in/out with server time and idempotent requests; late/early reasons; completion and incomplete tasks; exceptions with automatic missed clock-in/out detection; coordinator corrections with full history; shift in progress/completed; optional consented location; dashboards. 14 new tests (102 total) |
| 3 Checklists (v1.0.8) | ✅ migration 0016; templates by support type/participant; snapshot per shift; five answer states with explanations; credential-restricted tasks; worker and coordinator screens; 8 new tests |
| 4 Progress notes (v1.0.9) | ✅ migrations 0017–0018; configurable sections; draft/submit/return/approve; amendments keep originals; author/manager-only access; rule-based writing checks; AI assistant interface + redaction (not connected); review queue and dashboards; 16 new tests |
| 5 Roles, invitations, location access (v1.1.0–1.1.4) | ✅ migrations 0019–0023; custom roles and 24 permissions; invitation routing by verified email; member employee records; location access for 15 permissions; see CHANGELOG |
| 6 Employee documents (v1.1.5) | ✅ migrations 0024–0025; categories, uploads, review, versions, private storage; see CHANGELOG |
| 7 Document expiry (v1.1.6) | ✅ migrations 0026–0027; dashboard, daily reminders, rostering checks; see CHANGELOG |
| 8 House teams and staffing (v1.1.7) | ✅ migration 0028; teams with history, requirements, coverage; see CHANGELOG |
| 9 House roster (v1.1.8) | ✅ migration 0029; patterns, preview, publish, this/future/all changes; see CHANGELOG |
| 10 Quality, security, upload speed (v1.1.9) | ✅ migration 0030; headers, rate limits, upload progress and fewer round trips, dashboards, accessibility; see CHANGELOG |
| 11 Platform foundation (v1.2.0) | ✅ migrations 0031–0032; platform roles with MFA, organisations, suspension, platform audit, escalation fix, role templates |
| 12 Support access and isolation matrix (v1.2.1) | ✅ migrations 0033–0034; just-in-time support sessions, organisation visibility, 48-table isolation tests |
