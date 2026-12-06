# HR Policies & Acknowledgement: assessment and plan

Assessed 6 Dec 2026 against production **1.2.4** (the brief says 1.1.8; nine releases have shipped since, including the shared document viewer). Nothing in this plan is built yet. Database changes below are a **proposal for approval**.

**Decided 6 Dec 2026:** the platform releases come first, and policies follow as 1.3.1–1.3.5; in-app notifications only for now (email once a provider is chosen); the local stand-in stays the signed-in test environment; five grouped permissions. The schema in section 2 is re-checked against the code at the start of 1.3.1.

## 1. What exists and how it's used

| Area | What's there | Use for policies |
|---|---|---|
| Tenancy | `organisation_id` on every table, composite `(organisation_id, id)` foreign keys, RLS default-deny, writes through `SECURITY DEFINER` functions | **Reuse** unchanged |
| Permissions | `permissions` catalogue (`module.action`, e.g. `documents.review`), system roles `administrator` / `coordinator` / `support_worker` plus custom roles, `has_permission_unscoped`, location scoping through `scoped_employee_ids` | **Extend** with a `policies.*` group; reports location-scoped like documents |
| People | `employees` (status `active` / `on_leave` / `inactive`, optional `user_id`), `organisation_memberships.role_id`, `employee_locations`, `house_assignments` (team role, start and end dates) | **Reuse** for audiences. No new role or house tables |
| Document viewer | `components/document-preview` (PDF.js 6.5, self-hosted, private bucket, 5-minute inline links, expiry renewal, every error state, phone to desktop) | **Extend** with thumbnails, search, full screen and a reading-progress callback. Still one viewer |
| Access log | `document_access_events` + `log_document_access` (1.2.4) | **Mirror** for policy versions |
| Storage | Private `employee-documents` bucket, content sniffing (`documents-server.ts`), 10 MB limit | **Reuse** checks; **new** private `policy-documents` bucket so existing bucket policies stay untouched |
| Notifications | `notifications` table, `private.notify()` (active members only, never notifies the actor), `channel` / `delivered_at` columns ready for a delivery worker | **Reuse** for in-app; **new** notification types |
| Scheduled jobs | `pg_cron` (document reminders daily, attendance every 15 min) | **Reuse** for reminders and overdue escalation |
| Audit | `audit_logs` (trigger-written; no insert for API roles), dashboard "recent activity" reads it | **Reuse** for admin actions; acknowledgements kept out of the dashboard feed |
| Rate limiting | `check_rate_limit(key, limit, window)` | **Reuse** for publish, reminders and acknowledgement |
| Sign-in return | Protected routes redirect to `/login?next=…` and come back (checked live today) | **Reuse** for links in notifications and email |
| Invitations | Link is created in CareRoster; administrators send it themselves | **Reuse** for staff without an account |
| Platform support | Support sessions see document **metadata only**, never files | Policies get the same rule: no file access for platform staff |
| Tests | 368 unit/database tests (PGlite), 110 browser tests, CI on every push | **Extend** |

**Gaps that change the brief:**
1. **No email delivery exists.** There's no "organisation's configured email delivery system": `docs/SECURITY.md` records that invitation emails aren't sent automatically. Email needs a provider decision (section 6).
2. **No feature flags** (planned as Release H). Not needed here: the admin pages only appear for `policies.*` holders, and the employee pages only appear once someone has been assigned a policy.
3. **"Managers" isn't a system role.** Audiences will offer every organisation role (system and custom) plus house team roles (team leader, house manager).
4. **No separate test Supabase project.** Signed-in browser tests run against a local stand-in with an in-memory Postgres (section 6).

## 2. Proposed database changes (additive only)

Two migrations: enum values first (their own migration, as before), then everything else. No existing table, policy or bucket is changed, except for two additions: new notification types, and a trigger that makes `audit_logs` append-only for everyone.

**Permissions** (the repository's style is a few clear switches per module, not one per button):

| Key | Lets you | Default roles |
|---|---|---|
| `policies.view` | See the policy library, drafts and previous versions | Administrator, Coordinator |
| `policies.manage` | Create and edit drafts, upload files, categories, archive | Administrator |
| `policies.publish` | Publish, choose audience and due dates, assign to individuals and new staff, distribute new versions | Administrator |
| `policies.view_reports` | Acknowledgement reports, export, send reminders (location-scoped) | Administrator, Coordinator |
| `policies.correct` (sensitive) | Record a correction against an acknowledgement, with a reason | Administrator |

Acknowledging your **own** assignment needs no permission, the same as "My documents", so a role setting can't stop staff from acknowledging.

**Tables:**

| Table | Purpose and rules |
|---|---|
| `policy_categories` | Per organisation; name, active |
| `policies` | Title, description, category, status (`draft` / `published` / `archived`), `current_version_id`, `review_on`, created/archived by and at |
| `policy_versions` | Version label ("2.0"), storage path, **SHA-256** (computed on the server from the stored file), type, size, change summary, effective date, publish-at (for **scheduled** publishing), published at/by, mandatory, due date or "due N days after assignment", final-page requirement, attestation text and attestation version, include-new-staff flag. **Published versions are immutable** (trigger, which applies to definer functions too); file paths can't be reused or overwritten |
| `policy_audience_rules` | The audience as configured: all active staff, roles, house team roles, houses, locations, individual employees |
| `policy_assignments` | **Snapshot at publish**: one row per employee per version; due date, mandatory, status (`pending` / `acknowledged` / `cancelled` / `superseded`), source (`publication` / `new_version` / `onboarding` / `manual`), cancel reason. Unique per version and employee |
| `policy_acknowledgements` | Evidence: assignment (unique, so it can't be acknowledged twice), version, employee, user, time, exact attestation text and version, the document hash shown, method (`in_app` / `accessibility_arrangement`), final page reached, request id (replay-safe). **No update or delete for anyone**, enforced by trigger |
| `policy_acknowledgement_corrections` | Append-only: what was corrected, why, by whom. The original stays |
| `policy_reading_sessions` | Started, last seen, ended, highest page, page count, pages viewed (a bounded set), final page reached. No scroll, mouse or key tracking |
| `policy_reminders` | One row per assignment, reminder kind and channel, so no duplicate notifications |
| Organisation settings (columns) | Reminder schedule: days before due (default 3), on the due date, overdue repeat interval, manager escalation after N days |

**Storage:** new private bucket `policy-documents` (PDF only to start; 20 MB, checked by content). Files can be read by `policies.view` holders, and by an employee for versions they've been assigned (including past ones, for their history). Uploads are only allowed to draft versions and paths can't be overwritten.

**Rules from the brief, as enforced:**
- **Who gets an assignment:** only active employees in the audience when it's published. Leavers keep their records: employees with evidence can't be deleted, only made inactive.
- **Role or house changes** never remove existing assignments. They affect only future publications and new-staff assignment.
- **New staff** receive a published version only if it was published with "include new staff" and they match its audience. Administrators can add anyone manually at any time.
- **New version:** the administrator chooses the original audience, selected employees, or only newly assigned staff. Open assignments for the old version become `superseded`, and its acknowledgements stay intact.

## 3. Employee and admin experience

- **Settings → HR & Policies → Policy documents:** tabs for all, draft, scheduled, published, archived, pending and overdue. A draft editor with upload progress and preview, then a publish step (audience with live recipient count, dates, mandatory, final-page rule, new-staff option) and a confirmation.
- **My documents → Policies & acknowledgements:** outstanding first (due date, overdue in red), then acknowledged (date and version). One tap opens the viewer. Acknowledge is enabled at the final page; the dialog uses the brief's wording, and Confirm is required. Shows "Recorded" on success.
- **Dashboard card and notification** for new and overdue items. Links go to `/policies/<assignment>`, through sign-in, with access checked again.
- **Accessibility:** the viewer's page buttons and keyboard reach the last page without scrolling. For anyone who still can't, an administrator can record an accessibility arrangement for that employee, which waives the final-page rule. It's recorded as the acknowledgement method.
- **Wording:** "acknowledged", never "signed". The UI and documentation don't claim it proves comprehension or legal compliance. Competency checks stay separate.

## 4. Security risks and how they're handled

| Risk | Control |
|---|---|
| Acknowledging for someone else, or replaying | The function takes only the assignment id, derives the employee from the session, requires a pending assignment and the right version, unique per assignment, idempotent on request id, rate-limited |
| Editing evidence | No update/delete grants and a trigger that refuses changes for every role; corrections are separate rows |
| Changing a published file | Version content fields are immutable; storage refuses overwrite; hash computed on the server at publish and recorded in each acknowledgement |
| Cross-tenant or unassigned access | RLS and storage policy check the organisation and either the permission or an assignment; a 3-organisation isolation matrix like 1.2.1 |
| Malicious PDF | Content check, size limit, viewer with scripting, XFA and WebAssembly off. **No malware scanner**, same decision as 1.2.3 |
| Link leakage | Links carry only an assignment id, never a token or file URL; signed links are 5 minutes, not cached, not logged |
| Platform staff | No policy file access; support sessions would see metadata only |
| Over-collection | Reading sessions store page numbers and times only |

## 5. Releases (patch 1–9, then minor; numbered after the platform releases)

| Version | Contents |
|---|---|
| **1.3.1** | Viewer: thumbnails, search, full screen, progress callback. Schema, permissions, bucket. Categories and drafts: upload, preview, edit |
| **1.3.2** | Publish (now or scheduled), audience snapshot, My policies, reading progress, acknowledgement, in-app notifications. First end-to-end release |
| **1.3.3** | Reminder schedules, overdue status, escalation, reporting dashboard, filters, CSV export |
| **1.3.4** | New versions with the three distribution choices, history, corrections |
| **1.3.5** | Onboarding integration, performance measurements, security and accessibility hardening |
| later | Email delivery (once a provider is chosen) |

Each release ships through the usual process: branch, CI, migrations, production checks and live verification.

The platform releases (houses and history import, Xero integration, payroll, feature flags, monitoring, hardening) come first, as 1.2.5–1.3.0.

## 6. Decisions (6 Dec 2026)

1. **Order:** platform releases first; policies follow as 1.3.1–1.3.5.
2. **Email:** in-app only for now. Email is added once a provider and sending domain are chosen.
3. **Signed-in tests:** the local stand-in with the in-memory database, which runs the real migrations. No second Supabase project.
4. **Permissions:** five grouped switches.
