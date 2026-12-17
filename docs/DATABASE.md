# CareRoster — Database design

Migrations live in `supabase/migrations/` and are the source of truth:

| File | Contents |
|---|---|
| `…0001_extensions_and_types.sql` | `private` schema, enum types |
| `…0002_core_tables.sql` | Tables, keys, constraints, indexes |
| `…0003_rls.sql` | Helper functions, grants, RLS policies |
| `…0004_triggers_audit_notifications.sql` | `updated_at`, new-user profile, guards, audit, shift status sync, notifications |
| `…0005_rpc.sql` | `create_organisation`, `get_shift_conflicts`, `assign_worker`, `respond_to_shift_offer`, `cancel_shift` |
| `…0006_policy_and_index_tuning.sql` | Splits combined write policies (one policy per read) and indexes the tenant foreign keys |
| `…0008_rostering.sql` | `save_shift` (single or recurring, local times converted in the org's zone), `reschedule_shift`, `remove_assignment`, `suggest_workers`; guard trigger re-checking conflicts whenever a staffed shift moves |
| `…0009_availability_tweaks.sql` | Workers can delete their own unavailable dates; allocation blocked on draft shifts |
| `…0010_dashboards_notifications.sql` | `upcoming_conflicts` RPC (managers only), `mark_notifications_read`, `notifications` added to the Realtime publication |
| `…0011_rls_performance.sql` | Set-based read policies on shifts, shift_participants, shift_assignments and participants (same rules, evaluated once per query) |
| `…0012_fk_indexes.sql` | Partial indexes covering the remaining foreign keys (advisor clean-up) |
| `…0013_phase2_foundations.sql` | Support types (+ required credentials), service locations (+ employee/participant links), shift support type / location / contact person, participant alerts and goals, extra sensitive fields (instructions, communication and support preferences), `shift_events` timeline, `private.can_manage`, `update_my_contact_details`; `save_shift` and `get_shift_conflicts` extended (missing credential check) |
| `…0014_notification_types_attendance.sql` | Notification types `attendance_exception`, `attendance_corrected` |
| `…0015_attendance.sql` | `shift_attendance`, `attendance_corrections`, `attendance_exceptions`; `clock_in`, `clock_out`, `correct_attendance`, `record_attendance_exception`, `resolve_attendance_exception`, `refresh_attendance_exceptions`, `set_attendance_location`; missed-attendance detection every 15 minutes via pg_cron |
| `…0016_checklists.sql` | `checklist_templates`, `checklist_template_items`, `shift_checklists` + `shift_checklist_items` (snapshots), `checklist_responses`; `start_shift_checklists`, `save_checklist_response`; `private.my_confirmed_shift_ids` |
| `…0017_notification_types_notes.sql` | Notification types for submitted, returned, approved and amended notes |
| `…0018_progress_notes.sql` | `progress_note_sections` (seeded), `progress_notes`, `progress_note_amendments`, `progress_note_activity`; `save_progress_note`, `submit_progress_note`, `return_progress_note`, `approve_progress_note`, `amend_progress_note`, `set_note_settings`; organisation flags `notes_require_approval`, `ai_note_assistant_enabled` |
| `…0019_roles_permissions.sql` | `permissions` catalogue, `roles`, `role_permissions`, `role_change_events`; `organisation_memberships.role_id` and `invitations.role_id` (backfilled to built-in roles); `private.has_permission`, `has_any_permission`, `orgs_with_permission`, `can_grant_role`; `create_role`, `update_role`, `set_role_active`, `set_role_permissions`, `assign_member_role`, `create_role_invitation`, `my_access`, `role_members`, `role_history`; every role-based access rule and function moved to permissions |
| `…0020_invitation_routing.sql` | `my_invitations` (open invitations for the caller's verified email), `accept_invitation_by_id`, shared `private.complete_invitation` (row-locked); `accept_invitation` now uses it with the same rules and messages |
| `…0021_role_history_order.sql` | `role_change_events.seq` so role history lists changes made in the same millisecond in the right order |
| `…0022_member_employee_records.sql` | `private.ensure_employee_for_member` (link by email or create); `complete_invitation` creates the employee record for worker-app roles; `add_member_as_employee`; `list_members` returns `employee_id`; backfill for existing worker-app members |
| `…0007_invitations_and_storage.sql` | `invitations` table and functions (`create_invitation`, `get_invitation`, `accept_invitation`, `revoke_invitation`, `list_members`); `organisation-logos` storage bucket and policies |

## Entity relationships

```mermaid
erDiagram
  organisations ||--o{ organisation_memberships : has
  auth_users ||--|| user_profiles : has
  auth_users ||--o{ organisation_memberships : joins
  organisations ||--o{ participants : owns
  participants ||--|| participant_sensitive_info : "restricted"
  participants ||--o{ participant_contacts : "emergency contacts"
  participants ||--o{ participant_preferred_workers : prefers
  organisations ||--o{ employees : employs
  auth_users |o--o{ employees : "login for"
  employees ||--o{ employee_qualifications : has
  employees ||--o{ employee_certifications : "certs & training"
  employees ||--o{ employee_availability : "weekly"
  employees ||--o{ employee_unavailability : "dates & leave"
  employees ||--o{ participant_preferred_workers : "preferred by"
  organisations ||--o{ shift_recurrences : owns
  shift_recurrences |o--o{ shifts : generates
  organisations ||--o{ shifts : owns
  shifts ||--o{ shift_participants : with
  participants ||--o{ shift_participants : attends
  shifts ||--|| shift_internal_notes : "managers only"
  shifts ||--o{ shift_assignments : staffed_by
  employees ||--o{ shift_assignments : works
  organisations ||--o{ notifications : scopes
  organisations ||--o{ audit_logs : records
```

## Tables

The brief's 14 entities are all present. Five supporting tables were added
because the requirements need them:

- `participant_sensitive_info`: risk, support requirements and important information, kept separate so it can have **stricter access** than the basic profile.
- `participant_contacts`: emergency contacts (one-to-many).
- `participant_preferred_workers`: preferred support workers (many-to-many).
- `shift_participants`: lets group activities include several participants.
- `shift_internal_notes`: internal scheduling notes that support workers must not see. Postgres RLS works row by row, so a column can't be hidden per role; a separate table solves that.

| Table | Purpose | Key constraints |
|---|---|---|
| `organisations` | Tenant | ABN 11 digits, unique among active orgs; AU state; 4-digit postcode; valid IANA time zone (trigger); `plan`, `plan_limits` for billing |
| `user_profiles` | One per auth user (global) | PK = `auth.users.id`; created by trigger on sign-up |
| `organisation_memberships` | User ↔ org with `role` and `status` | Unique (org, user); trigger keeps ≥1 active admin |
| `participants` | Participant profile | NDIS number 9 digits, unique per org; `status` active/inactive/discharged; `archived_at` |
| `participant_sensitive_info` | Risk / support requirements | PK = participant; composite FK |
| `participant_contacts` | Emergency contacts | composite FK |
| `participant_preferred_workers` | Preferred workers | composite FKs to participant and employee |
| `employees` | Workforce record; optional `user_id` login | Unique (org, user); screening and WWCC status + expiry |
| `employee_qualifications` | Qualifications | composite FK |
| `employee_certifications` | First aid, CPR, other certs, **training records** (`kind`) | expiry ≥ issue |
| `employee_availability` | Weekly windows in local time | `day_of_week` 0–6 (Sun–Sat); end > start, or end = 00:00 meaning midnight |
| `employee_unavailability` | Unavailable dates and leave requests | `kind` unavailable/leave; `status` pending/approved/rejected |
| `shift_recurrences` | Recurrence rule | daily/weekly/fortnightly; end date or count required |
| `shifts` | A shift | end > start; ≤ 24 h; cancelled ⇒ `cancelled_at`; 10 categories; 9 statuses |
| `shift_participants` | Participants on a shift | composite FKs; participant `on delete restrict` |
| `shift_internal_notes` | Coordinator-only notes | composite FK |
| `shift_assignments` | Worker ↔ shift | Unique (shift, employee); conflicts snapshot and override reason must be set together |
| `notifications` | In-app notifications | `channel`, `delivered_at` ready for email/SMS/push |
| `invitations` | Staff invitation (email, role, optional employee to link) | Only a SHA-256 hash of the token is stored; one open invitation per email per org; expires after 7 days; readable by admins only, written only through functions |
| `audit_logs` | Append-only audit trail | No FK on `organisation_id`, so history survives deletes |

### Tenant integrity
Every parent table has `unique (organisation_id, id)`, and every child
references it with `foreign key (organisation_id, parent_id)`. Postgres therefore
rejects, for example, assigning Provider B's employee to Provider A's shift,
even from privileged code. This is covered by a test.

### Indexes
Indexes cover every foreign-key lookup used by policies, plus the main access paths:
`shifts (organisation_id, starts_at)`, `shifts (organisation_id, status)`,
`shift_assignments (employee_id, status)`, availability by `(employee_id, day_of_week)`,
unavailability by `(employee_id, starts_at, ends_at)`, unread notifications,
and audit logs by `(organisation_id, created_at desc)`.

### Shift status
`shifts.status` is kept in step with its assignments by `private.sync_shift_status()`:
enough assigned workers who have all accepted ⇒ `accepted`; enough assigned ⇒ `assigned`; any offer ⇒ `offered`;
only declines ⇒ `declined`; otherwise `open` (or stays `draft`). `cancelled`, `completed`
and `in_progress` are set explicitly and are never overwritten.

### Adding tables later
Each new tenant table needs: an `organisation_id` column, composite FKs,
`enable row level security`, policies, and `revoke all … from anon` (Supabase
grants new tables to `anon` by default). Add a test in `tests/db/`.

### Phase 2 additions (0013)
| Table | Purpose | Who can read | Who can write |
|---|---|---|---|
| `support_types` | Configurable kinds of service (seeded with 10 per organisation) | all members | administrators |
| `support_type_requirements` | Credentials (certification kinds) a worker must hold for a support type | all members | administrators |
| `service_locations` | Head office, branches, SIL homes, programs | all members | administrators |
| `employee_locations`, `participant_locations` | Who belongs where (used for location scoping later) | managers (+ own rows for workers) | administrators / managers |
| `participant_alerts` | Pinned alerts with severity | managers; workers assigned/accepted on a current shift | managers |
| `participant_goals` | Goals from the participant's plan | as alerts | managers |
| `shift_events` | Append-only shift history | managers; workers allocated to the shift | database functions and triggers only |

`shifts.category` is kept and set from the support type, so older code and exports still work.

### Rostering alerts (0047–0048, version 1.3.0)
- `0047`: `assignment_status` += `withdrawn`; `notification_type` += `vacancy_opened`, `vacancy_escalated`, `vacancy_resolved` (enum values in their own migration).
- `shift_assignments`: `withdrawn_at`, `withdrawn_reason`, `withdrawn_by`. `withdrawn` is not a live status (every status check uses a positive list), so the shift returns to unfilled. `assign_worker` can re-offer a withdrawn worker. The shift timeline records `withdrawn`.
- `notifications`: `priority` (`low`/`normal`/`high`/`critical`, default `normal`; `shift_cancelled` defaults to `high`), `acknowledged_at`, `vacancy_id`, `dedupe_key` (unique per recipient).

| Table | Purpose | Who can read | Who can write |
|---|---|---|---|
| `rostering_alert_settings` | Per organisation: urgent window, response times, management repeat, phone threshold, rostering phone | members | `set_rostering_alert_settings` (`settings.manage`) |
| `rostering_recipients` | Primary / secondary / backup / management contacts, optionally per house | `settings.manage` or unscoped `shifts.allocate` | `set_rostering_recipients` (`settings.manage`, step-up) |
| `shift_vacancies` | One open request per shift and source allocation: cause, reason, priority, status (open, acknowledged, resolved, closed), current tier, next escalation | `shifts.allocate` or `shifts.view_all` at the shift's location | database functions only |
| `vacancy_events` | Append-only alert history (opened, notified, escalated, repeated, priority raised, acknowledged, reminder, resolved, closed) | whoever can read the vacancy | database functions only; updates and truncation refused |

- RPCs: `report_cannot_attend` (the worker's own assigned/accepted allocation, before it starts, reason required), `acknowledge_vacancy`, `close_vacancy`, `my_vacancy_alerts`, `rostering_candidates`, `set_rostering_recipients`, `set_rostering_alert_settings`. `cancel_shift` and `remove_assignment` were extended; `on_assignment_change` resolves vacancies once the shift is covered, and a shift cancellation resolves them through a trigger.
- `private.member_has_permission_at(org, user, key, location)` checks a permission for any member (not the caller), so recipients are re-checked at send time. `private.escalate_vacancies()` runs every minute through pg_cron job `careroster-vacancy-escalation`, using `for update skip locked`.

### Removing an employee (0044, version 1.2.8)
- `employees`: `removed_at`, `removed_by`, `purge_after`, `purged_at`. Trigger `employees_removed_guard` makes a removed record read-only, except for the scheduled anonymisation. `refuse_removed_employee` triggers stop new shifts, documents, house links, availability, notes or attendance being attached to a removed employee.
- `public.employee_removal_preview`, `public.remove_employee`: see the CHANGELOG for behaviour. The function needs `users.manage` and is on the step-up list.
- `private.storage_purge_queue`, plus the storage policy "employee documents: remove purged". `public.pending_storage_purge` and `public.complete_storage_purge` let the app delete the files through the Storage API (direct deletes from `storage.objects` aren't allowed).
- `private.purge_removed_employees()`: runs daily at 16:50 UTC through pg_cron and anonymises removed records once `purge_after` has passed.
- `private.audit_row()`: also redacts values when `careroster.audit_redact` is on for the transaction.

### Passkeys (0042–0043, version 1.2.6)
- `0042`: notification type `security_notice` (enum value in its own migration).
- `0043`: `public.organisation_security`, `private.platform_security`, `private.passkey_recoveries`; helpers `private.session_passkey_at`, `session_has_passkey`, `user_has_passkey`, `passkey_deadline`, `privileged_passkey_deadline`, `auth_policy_ok`, `privileged_auth_ok`, `platform_passkey_ok`, `step_up_required`, `is_step_up_request`; `public.pre_request_check` set as the PostgREST pre-request function; patched `has_permission`, `has_permission_unscoped`, `orgs_with_permission_unscoped`, `scoped_location_ids`, `require_platform`, `is_platform_admin`, `platform_whoami`; RPCs `my_security_status`, `my_security_overview`, `set_passkey_policy`, `org_passkey_coverage`, `start_passkey_recovery`, `platform_set_passkey_policy`, `platform_start_passkey_recovery`, `platform_security_settings`.
- Rollback of the Data API gate alone: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';` (the in-database checks stay).

### Security fixes (0041, version 1.2.5)
| Object | Purpose |
|---|---|
| `private.audit_evidence_immutable()` + triggers | `audit_logs` and `security_events` refuse UPDATE, DELETE and TRUNCATE |
| `private.complete_invitation` (replaced) | Also requires the account's email to match the invitation and be verified |
| `record_account_security_event(kind)` | Records a security event for the signed-in user (`password_changed`); one per minute |

### Document access (0040, version 1.2.4)
| Object | Purpose |
|---|---|
| `document_access_events` | Who previewed or downloaded which document and when; append-only; select with `audit.view`; no FK, so it survives deletion |
| `private.can_view_document(id)` | The `ed_select` read rule as a function (tested against the policy) |
| `log_document_access(doc, 'viewed' \| 'downloaded')` | Records access after checking visibility; repeats within a minute recorded once |
| `document_access_history(doc, limit)` | Recent access with names, for `audit.view` holders who can see the document |

### Document import (0037–0039, version 1.2.3)
| Object | Purpose |
|---|---|
| `document_status` + `imported`; `migration_entity` + `employee_documents` | Imported – verification required; document batches |
| `employee_documents.source_batch_id`, `source_path` | Which import a document came from and its path in the archive |
| `migration_batches.source_fingerprint`, `source_kind` + `zip` | Recognises the same archive if the page is reopened |
| `migration_create_document_batch(org, file, fingerprint, entries)` | File list in; matching (`private.doc_match_employee`, `doc_match_category`, `doc_evaluate`) |
| `migration_set_document_row(batch, row, change)` | A person's choice: employee, category, dates, reference, confirm, include/leave out |
| `migration_import_document(batch, row, path)` | Records one uploaded file as `imported` (checks folder, owner, type, size against the archive entry) |
| `migration_discard_document`, `migration_fail_document`, `migration_finish_documents` | Content-check failures, upload failures, reconciliation |
| `migration_rollback_chunk` | Now also removes unverified, unchanged imported documents and returns their file paths |
| `review_employee_document`, `document_compliance` | `imported` can be approved (verified) or rejected; counts as awaiting review |
| storage policy "remove rolled-back imports" (`private.can_remove_import_file`) | People who can import may delete files of rolled-back or failed import rows |
| `migration_set_mapping`, `migration_import_chunk` | Now guards: refuse document batches (the spreadsheet versions moved to `private.*_rows`) |
| 0039 | API roles lose TRUNCATE/REFERENCES/TRIGGER on all tables; `anon` loses INSERT/UPDATE/DELETE; same for future tables |

### Migration Centre (0035–0036, version 1.2.2)
| Object | Purpose |
|---|---|
| permission `data.import` | Needed with `employees.manage` or `participants.manage`, held for the whole organisation |
| `migration_batches` | One import: file, sheet, headings, mapping, options, status, counts, approval, reconciliation, rollback, retention |
| `migration_rows` | Each row's raw cells, cleaned values, errors, warnings, duplicate flags, decision, created record and its `updated_at` at creation |
| `migration_templates` | Field → column heading, per organisation and type |
| `employees` / `participants` + `source_batch_id`, `source_reference` | Where an imported record came from; `source_reference` unique per organisation (case-insensitive) |
| `migration_create_batch`, `migration_add_rows`, `migration_finish_upload` | Upload (rows in order, ≤1,000 per call, ≤5,000 per import; a repeated chunk is ignored) |
| `migration_set_mapping`, `migration_validate_chunk`, `migration_finish_validation`, `migration_set_decision` | Mapping and checking (`private.migration_fields`, `private.migration_clean`, `private.import_date`, `private.migration_mark_duplicates`) |
| `migration_approve`, `migration_import_chunk`, `migration_rollback_chunk`, `migration_cancel` | Import and rollback in chunks; `private.record_in_use(table, id)` finds referencing rows from the foreign keys |
| `migration_save_template`, `migration_delete_template` | Templates |
| `private.migration_purge()` (pg_cron, daily) | Clears raw and cleaned cell values 30 days after a batch finishes |

All three tables are readable only with `data.import` (whole organisation) and are changed only through the functions above. Migration 0036 narrows their grants to `select` for `authenticated` and nothing for `anon` (Supabase's default privileges otherwise grant everything; RLS already refused writes).

### Platform support access (0033–0034, version 1.2.1)
| Object | Purpose |
|---|---|
| `notification_type` + `platform_support` | Notifies organisation administrators |
| `private.platform_support_sessions` | One row per session: organisation, platform admin, scope, reason, minutes, approval, start and expiry, end |
| `private.support_status(session)` | `active`, `pending_approval` (24 hours at most), `expired`, `ended` |
| `private.support_session(id, write)`, `private.support_log`, `private.notify_org_admins` | Checks and logging (not executable by API roles) |
| `platform_support_start`, `platform_support_approve`, `platform_support_end`, `platform_support_sessions` | Lifecycle (support admin and up; approval needs a different superadmin) |
| `platform_support_view(session, section)` | Read-only sections: overview, members, roles, locations, employees, shifts, documents, audit |
| `platform_support_assign_role(session, membership, role, reason)` | The one write action (approved write session only) |
| `organisation_support_sessions(org)`, `organisation_end_support_session(session, reason)` | The organisation's view and control |

### Platform foundation (0031–0032, version 1.2.0)
| Object | Purpose |
|---|---|
| `membership_status` + `org_suspended` | Set only by platform suspension |
| `guard_membership_identity` trigger; column grant `update (status, role, role_id)` | Memberships can't be repointed |
| `platform_role` enum; `private.platform_admins` | Platform roles (readonly < support < superadmin), with grant and revoke history |
| `private.require_platform(min)`, `private.is_platform_admin(min)`, `private.session_aal()` | Role **and** MFA (aal2) check |
| `private.organisation_platform_state` | Active or suspended, with reason, who and when, and the membership IDs paused |
| `private.platform_audit_events` | Append-only platform log |
| `platform_whoami`, `my_suspended_organisations` | Routing (no MFA needed) |
| `platform_overview`, `platform_organisations(search, status)`, `platform_organisation(id)`, `platform_audit(org, before, limit)` | Aggregate reads (read-only admin and up) |
| `platform_set_organisation_status`, `platform_grant_role`, `platform_revoke_role` | Superadmin actions, reason required |
| `platform_admins_list` | Support admin and up |
| `private.bootstrap_platform_superadmin(email)` | Operator-only, first superadmin |

### Rate limits (0030, version 1.1.9)
| Object | Purpose |
|---|---|
| `private.rate_limits (key, window_start, hits)` | Fixed-window counters. `key` is a 64-hex hash; no raw IP or email. Rows older than a day are pruned as the function runs |
| `private.security_events` | One row per tripped limit per window: kind, first 12 characters of the key, limit and window. Not reachable through the API |
| `public.check_rate_limit(key, limit, window_seconds, kind)` | Counts one attempt; returns 0 or seconds to wait. Callable by `anon` (sign-in happens before there is a user) and `authenticated`; it can only add to counters |

### House roster (0029, version 1.1.8)
| Object | Purpose |
|---|---|
| `shift_recurrences` (+ `location_id`, `employee_id`, `title`, `support_type_id`, `start_time`, `end_time`, `required_workers`, `participant_ids`, `ended_at`, `ended_reason`) | A house roster pattern is a recurrence with a template; `ends_on` is required when `location_id` is set |
| `private.worker_conflicts(org, employee, starts, ends, support_type, shift?)` | The conflict checks, shared by `get_shift_conflicts` (unchanged behaviour) and roster previews |
| `private.pattern_dates(...)` | Dates for daily / weekly / fortnightly patterns (same rule as the shift form) |
| `preview_house_pattern`, `publish_house_pattern`, `extend_house_pattern`, `change_house_pattern(shift, 'future' or 'all', changes)`, `end_house_pattern` | Roster operations; see SECURITY.md |

### House teams and staffing (0028, version 1.1.7)
| Table / function | Purpose |
|---|---|
| `house_assignments` | Employee ↔ location team membership: `assignment_type` (permanent, regular, relief, temporary), `team_role` (member, team_leader, house_manager), `starts_on`, `ends_on`, `end_reason`. No overlapping ranges per employee and house. Creating one also adds an `employee_locations` row |
| `house_staffing_requirements` | Per-house windows: `days` (0 = Sunday), `start_time`/`end_time` (end ≤ start = overnight), `workers_required`, optional effective dates |
| `house_coverage(location, from, days ≤ 42)` | Per window and day: required, confirmed (minimum concurrent assigned/accepted workers), offered, relief, open_shifts |

### Document expiry (0026–0027, version 1.1.6)
| Object | Purpose |
|---|---|
| `document_categories.blocks_rostering` | When on, `get_shift_conflicts` raises `document_missing` / `document_expired` without a valid approved document on the shift date |
| `document_compliance(org)` | Rows per current document (valid, expiring, expired, submitted, under_review, rejected) plus `missing` for required categories; reusable by a later compliance module |
| `document_reminders` | One row per document and reminder kind (expiring, expired) so each is sent once |
| `private.send_document_reminders()` | Daily via pg_cron job `careroster-document-reminders` (20:15 UTC) |

### Employee documents (0024–0025, version 1.1.5)
| Table | Purpose | Who can read | Who can write |
|---|---|---|---|
| `document_categories` | Upload rules per category: expiry rule, review, employee upload/view, restricted, required, reminder days, optional `certification_kind` | members of the organisation | `save_document_category` (`documents.configure`) |
| `employee_documents` | One row per uploaded file (a version). `replaces_id` chains versions; `status` draft → submitted → under_review → approved/rejected; superseded when a replacement is approved. Expired is derived from `expires_on` | the employee (visible categories); `documents.view` (+ `documents.view_restricted`); drafts only their uploader | RPCs only |
| `employee_document_events` | History: uploaded, submitted, review started, approved, rejected, replacement requested, superseded | whoever can see the document | RPCs only |

Storage bucket `employee-documents` (private). Optional `certification_id` / `qualification_id` link a document as evidence for an existing record.

### Location access (0023, version 1.1.4)
| Table / column | Purpose | Who can read | Who can write |
|---|---|---|---|
| `organisation_memberships.scope_all` | true = all locations (default) | as memberships | `set_member_scope` |
| `membership_locations` | A location-limited member's locations | members with `users.manage`; the member | `set_member_scope` only |
| `invitations.scope_all`, `scope_location_ids` | Locations applied on acceptance | as invitations | `set_invitation_scope`; defaulted by trigger |

### Attendance (0015, version 1.0.7)
| Table | Purpose | Who can read | Who can write |
|---|---|---|---|
| `shift_attendance` | One row per allocation: clock in/out (server time), method, optional location, completed?, worked minutes (generated) | managers; the worker (own rows) | database functions only |
| `attendance_corrections` | Append-only: field, old value, new value, reason, who, when | managers; the worker (own attendance) | `correct_attendance` only |
| `attendance_exceptions` | Late, early, missed, no-show, cancellations, interruptions; open → resolved | managers; the worker (own) | database functions only |

Rules enforced in the database: one attendance per allocation (unique), idempotent request ids, clock-in window, no overlapping open attendance for a worker, clock-out after clock-in, ≤ 36 hours, reason required for late/early and for every correction.
