# CareRoster — Security and privacy

> This describes the controls built into Phase 1. It is **not** a claim of
> compliance with the Privacy Act 1988 (Cth), the Australian Privacy
> Principles (APPs), or the NDIS Practice Standards. Compliance needs a formal
> assessment (for example a Privacy Impact Assessment) before you handle real
> participant data.

## 1.2.8 additions
- **Removing an employee:** revokes access in the database in one transaction: the membership, the employee–login link, invitations and notifications, and sessions when they belong to no other organisation. It needs `users.manage`, a fresh passkey check once passkeys apply, a reason and a typed confirmation. The existing guards still apply: the last-administrator guard, and the rule that a location-scoped administrator can't remove someone with wider access.
- Removed records are read-only and refuse new links. Files are deleted through the Storage API from a queue that only `users.manage` holders of that organisation can act on, and never while a document still uses the file.

## 1.2.6 additions
- **Second factor:** Supabase Auth WebAuthn MFA. A passkey check raises the session to AAL2 with an `mfa/webauthn` entry (and time) in the signed `amr` claim. The database reads only these signed claims (`private.session_passkey_at`); the app never sets a "verified" flag. Biometrics never leave the person's device.
- **Deadlines:** `organisation_security` (everyone / high-access dates) and `private.platform_security` (platform date and confirmation window). Dates must be 1–30 days ahead and can't be moved once in force.
- **Data API gate:** `public.pre_request_check` runs before every PostgREST request (`pgrst.db_pre_request`). After a deadline it answers `PASSKEY_REQUIRED` (403) for sessions without a passkey check, except for the account's own status and security pages; and `STEP_UP_REQUIRED` (403) for high-impact calls when the last passkey check is older than the window.
- **Inside the database:** high-access permissions (`users.manage`, `roles.manage`, `organisation.update`, `settings.manage`, `data.import`, `audit.view`, `documents.review`, `documents.configure`), employee-file storage policies, notifications and platform functions also check the passkey rule, so Storage and direct function calls follow it too.
- **Recovery:** `start_passkey_recovery` (organisation `users.manage`) and `platform_start_passkey_recovery` (platform superadmin) remove a person's passkeys and end their sessions. A reason is required, you can't reset yourself, at most 5 resets a day per administrator, and each is audited and notified.
- **Browser:** passkey prompts ask the device to verify the user; `Permissions-Policy` allows WebAuthn for this site only.

## 1.2.5 additions
- **Redirects:** `safeNextPath` resolves the destination against a fixed origin and returns only the path, query and fragment. Control characters, backslashes and their percent-encoded forms are refused before and after decoding. The sign-in and sign-up pages also clean the value before it reaches the form.
- **Rate-limit keys:** always HMAC-SHA256 (`src/lib/rate-key.ts`). With `RATE_LIMIT_SECRET` (32+ characters) the key is shared by every instance; without it, a random per-instance key. A plain hash, which anyone could reproduce, is never used.
- **Sessions:** a password change ends every other session (`signOut({ scope: "others" })`) and records `password_changed` in `private.security_events` through `record_account_security_event`, which only accepts known kinds for the signed-in user.
- **Invitations:** `private.complete_invitation`, the step every acceptance path ends in, requires the account's email to match the invitation and to be verified.
- **Append-only evidence:** triggers refuse UPDATE, DELETE and TRUNCATE on `public.audit_logs` and `private.security_events` for every role. Only a superuser disabling triggers could bypass this.
- **Supply chain:** see `.github/workflows/security.yml` and `.github/dependabot.yml`.

## 1.2.4 additions
- **Document preview** keeps the existing model:
  - private bucket; the record is read as the user (RLS) before a signed link is issued;
  - inline links last 5 minutes, downloads 1 minute;
  - the file is fetched by the browser without cookies or referrer and not cached;
  - unauthorised and unknown IDs get 404.
- **No third-party code:** PDF.js is served from CareRoster's origin. The CSP is unchanged (no `wasm-unsafe-eval`, no new origins).
- **Viewer hardening:** WebAssembly decoders, XFA and scripting are off, and images are capped at 64 MP. PDF.js 6.x contains no `eval` (CVE-2024-4367 class). The file's first bytes must match its type before rendering.
- **Access audit:** `document_access_events` records each preview and download through `log_document_access`. That function checks visibility with `private.can_view_document`, which is tested to agree with the `ed_select` policy for every user and document. The table is append-only and readable with `audit.view`.

## 1.2.3 additions
- **Document archives** are never uploaded whole. The browser reads the directory with `lib/migration/zip.ts`:
  - limits are checked first (2 GB, 2,000 entries, 6 levels, 200 MB per entry for listing);
  - zip-bomb ratio and real-output checks, and CRC verification;
  - unsafe paths are refused, and paths are never used to write anything.
- **Files are uploaded** by the person's own session into `<org>/<employee>/<uuid>.<ext>`. The existing storage policy decides who may write there, and `x-upsert: false` means a file is never overwritten.
- **Recording:** `migration_import_document` checks the upload's folder, owner, declared type and size against the archive entry. The server then reads the stored file's first bytes and removes record and file if they aren't a real PDF, PNG or JPG.
- **Never auto-approved:** imported documents have status `imported` until a reviewer verifies them (`documents.review`, existing rules including required expiry). They don't count as valid for compliance or rostering checks, and no existing document is superseded.
- **Malware:** no scanner is available; this is stated on each imported document rather than implied.
- **Grants:** API roles no longer hold TRUNCATE (which bypasses RLS) or, for `anon`, any write privilege, on any table, now or in future (default privileges changed).

## 1.2.2 additions
- **Migration Centre:** imported data goes through staging (`migration_rows`) and is checked in the database before anything is created. Nothing from a file reaches a live table without a person's approval.
- **Permission:** every function needs `data.import` and the matching manage permission, unscoped (`private.has_permission_unscoped`), so location-limited managers can't bulk import. Only the person who started an upload can add its rows. The tables have no write grants.
- **Privacy:** staged rows hold personal information, so they're readable only with `data.import`, never logged, and their cell values are purged 30 days after the import finishes (counts and record IDs stay for rollback). Unmapped columns are never added to records. No outside AI is used; the browser only sends cell values, and the file itself isn't stored.
- **Integrity:** duplicates are flagged and never merged. Rollback deletes only records it created that are unchanged (`updated_at` equals its value at creation), not linked to a login and not referenced by any foreign key; everything else is kept. Audit entries for imported and rolled-back records carry the reason ("Imported from file.csv (Migration Centre)").
- **File handling** (`lib/migration/zip.ts`, also for document archives in 1.2.3): entry count, size, total and depth limits checked before reading; compression-ratio and real-output checks against zip bombs; CRC check; absolute and `..` paths refused; encrypted, ZIP64 and unknown methods refused. Downloaded CSVs neutralise cells starting with `=`, `+`, `-` or `@`.

## 1.2.1 additions
- **Support sessions:** `private.platform_support_sessions`.
  - Each session belongs to one organisation, one platform admin and one reason, with scope `read` or `write` and 15–240 minutes.
  - Write needs approval by a different superadmin. Expiry is checked on every call.
  - All access goes through `private.support_session(id, write)`, which needs the caller to be the session owner, aal2 and an active session.
  - Reads use `platform_support_view(session, section)`, with fixed sections that exclude participants, notes and files. The only write is `platform_support_assign_role`, which goes through the normal membership triggers.
  - Every call is logged to `platform_audit_events`.
  - Organisations see sessions through `organisation_support_sessions` (`audit.view` or `users.manage`) and can end them with `organisation_end_support_session` (`users.manage`).
- **Isolation matrix:** `tests/db/isolation-matrix.test.ts` checks every `organisation_id` table for cross-tenant reads, updates and deletes, plus storage and function probes, across three organisations.

## 1.2.0 additions
- **Membership rows:**
  - `user_id`, `organisation_id` and `id` are immutable (`guard_membership_identity` trigger, applied to every caller).
  - `authenticated` may update only `status`, `role` and `role_id` (column grant).
  - This closes an escalation where a `users.manage` holder could repoint an Administrator membership at another account.
  - Direct inserts by `users.manage` holders remain possible but are checked by `sync_member_role`, so nobody can give access they don't hold. This is a recorded low residual risk: user IDs aren't discoverable.
- **Platform roles:**
  - Held in `private.platform_admins`, so they're unreachable through PostgREST.
  - Every platform function calls `private.require_platform(min_role)`, which needs an active grant **and** `aal = aal2` in the JWT.
  - Bootstrap is `private.bootstrap_platform_superadmin(email)`: operator only, not executable by `authenticated` or `service_role`, and refuses once a superadmin exists.
- **Suspension:** active memberships become `org_suspended`. Only platform functions can set or clear it (`app.platform_action`), and reactivation restores the recorded IDs only.
- **Platform audit:** `private.platform_audit_events` has `BEFORE UPDATE/DELETE/TRUNCATE` triggers that raise for every role.

## 1.1.9 additions
- **Headers:** CSP (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`; connections limited to this site and our Supabase project), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and COOP. `src/lib/security-headers.ts`.
- **Rate limits** for sign-in, sign-up and password reset: `public.check_rate_limit` with counters in `private.rate_limits`, keyed by SHA-256 (or HMAC, with `RATE_LIMIT_SECRET`) hashes of action, IP and email. Tripped limits go to `private.security_events`, which isn't readable through the API.
- **Full 27-point review:** `SECURITY-PROMPT.md`.

## Controls

| Area | Control | Where |
|---|---|---|
| Authentication | Supabase Auth (email + password, email confirmation, password recovery). Server verifies identity with `getUser()` / `getClaims()`, never the unverified cookie session | `lib/auth/session.ts`, `lib/supabase/proxy.ts` |
| Passwords | ≥10 characters, letter + number (also set Supabase's leaked-password protection, see Deployment) | `lib/validation/auth.ts` |
| Account enumeration | Same message for wrong email or wrong password; same message for password reset whether or not the account exists | `(auth)/actions.ts` |
| Open redirects | `next` parameter must be a same-site relative path | `safeNextPath()` |
| Sessions | Cookies managed by `@supabase/ssr`, refreshed by `proxy.ts`; `Secure` in production and `SameSite=Lax` (1.1.9). **Not HttpOnly**: the browser client needs the token for live notifications and direct uploads (see SECURITY-PROMPT.md check 15). Sign-out revokes the session | `lib/supabase/cookie-options.ts` |
| Tenant isolation | RLS default-deny on every table; composite FKs; RPC role checks | migrations 0002, 0003, 0005 |
| RBAC | Named permissions held through organisation roles, checked in the database for every row and every privileged function; the app reads the same permissions for UI | `0019_roles_permissions.sql`, `permissions.ts` |
| Least privilege | `anon` has no table access; no service-role key in the app; helper functions live in the non-exposed `private` schema | `0003_rls.sql` |
| Function safety | All `SECURITY DEFINER` functions pin `search_path = ''` and use schema-qualified names | all migrations |
| Sensitive participant data | Separate table; workers only see it while assigned or accepted on a current shift; audit log records *which* fields changed, never their values | `participant_sensitive_info`, `audit_row('redact')` |
| Internal notes | Separate manager-only table | `shift_internal_notes` |
| Validation | Zod on the client **and again on the server**; Postgres CHECK constraints as the final layer | `lib/validation`, migrations |
| Injection | Supabase client and RPC use parameterised queries; no SQL is built from strings | |
| Staff invitations | Random 244-bit token shown once; only its SHA-256 hash is stored and it never enters the audit log. Works once, within 7 days, and only for a signed-in user whose verified email matches. Re-inviting revokes the previous link. No Supabase secret key needed | `0007_invitations_and_storage.sql` |
| File storage | Logo bucket accepts PNG/JPG/WebP up to 1 MB; only that organisation's administrators can write to its folder (`<organisation_id>/…`) | `0007` storage policies |
| Audit | Append-only, written by triggers; administrators can read but nobody can write directly; override and cancellation reasons recorded | `audit_logs` |
| Leave approval | Trigger stops workers approving their own leave | `guard_unavailability` |
| Conflict checks can't be bypassed | Allocations are created only through `assign_worker`; assignments have no direct insert/update rights; a trigger re-runs conflict detection whenever a staffed shift's time changes, however the change arrives (form, calendar, or direct API call). Only administrators can override, with a recorded reason | `0005`, `0008` |
| Drafts stay private | Workers can't be allocated (or notified) until a shift is published | `0009` |
| Error handling | User-facing errors are generic; database details stay in server logs | actions, `error.tsx` |
| Data residency | Plan to host Supabase in `ap-southeast-2` (Sydney) | Deployment |

## Testing (Stage 1, all passing)

`npm test` runs 29 tests in about 3 seconds. 18 database tests run the real
migrations in Postgres (PGlite) and act as real users:

**Tenant isolation**
- Signed-out (`anon`) users can't read any table or call any RPC.
- Provider B reads 0 rows from 9 of Provider A's tables, including direct primary-key lookups and staff profiles.
- Provider B can't insert into, update, or add itself as admin to Provider A, and can't allocate Provider A's shifts.
- Cross-tenant references are rejected by foreign keys even for privileged code.

**Permissions**
- Coordinators can't create employees or read audit logs.
- Workers see no shifts, participants or colleagues until they are allocated.
- Workers can't create assignments directly or through the RPC.
- Nobody, coordinators included, can edit an assignment directly to skip the conflict checks.
- The last administrator can't be demoted.
- Workers can't approve their own leave.

**Allocation**
- An offer notifies the worker and shows the basic participant profile, but not the sensitive information or internal notes.
- A worker can't answer someone else's offer.
- Accepting unlocks the sensitive information and notifies the coordinator; Provider B sees no notifications.
- Overlap, availability (in local time), no-availability and leave conflicts are detected.
- Conflicts block coordinators. Only administrators can override, and the reason is stored on the assignment and in the audit log.
- Cancelling notifies allocated workers.
- Sensitive values are never written to the audit log.

### Dashboards and notifications (Stage 4)
- Dashboard figures are ordinary queries through RLS, so a coordinator or worker can only count what they can already read. Nothing is cached across users.
- `upcoming_conflicts` is SECURITY DEFINER but checks `private.is_manager(p_org)` first; workers get an error.
- Realtime applies RLS to `notifications`, so each user only receives their own rows. `mark_notifications_read` only touches the caller's rows.
- Workers see participant support details on a shift only once they are assigned or have accepted it, not while it is only offered.

The isolation tests were mutation-checked: replacing a participant policy with
`using (true)` makes three tests fail.

### Hardening (Stage 5)
- Read policies on the four highest-volume tables were rewritten as set lookups (migration 0011). The rules are identical; five new tests pin the edge cases (declined offers, suspended members, the participant window, unfiltered reads).
- CI runs the full database security suite and accessibility lint on every push.
- **Supabase advisor findings accepted by design:** the `SECURITY DEFINER` functions callable by signed-in users are the intended API (`create_organisation`, `assign_worker`, `save_shift`, etc.). Each checks the caller's role and organisation itself, and direct table writes they protect are blocked by RLS. `get_invitation` is callable signed-out on purpose so the invite page can show who the invitation is for; given the full 64-character token, it returns only the organisation name, role, invited email and whether the invitation is open, accepted, revoked or expired. Tokens can't be guessed or enumerated. Unused-index notices reflect the tiny current data volume.
- **Open advisor finding that needs you:** leaked-password protection (Supabase dashboard setting).

### Phase 2 Stage 1
- New tables follow the same model: organisation-owned, composite foreign keys, RLS default-deny, audit trigger (alerts and goals are redacted in the audit log).
- Participant alerts and goals use the **sensitive** rule (assigned/accepted workers only, ±7/14 days), not the basic profile rule.
- `shift_events` has no write policies; only database functions and triggers add to it, so the history can't be edited from the app.
- Workers can change only their own phone and address (`update_my_contact_details`); everything else on the employee record stays administrator-only.
- `private.can_manage(org, location)` is the single management check for Phase 2 policies; it ignores the location until location scoping is designed and reviewed (PHASE2_PLAN.md section 6).
- Allocation now flags workers missing a credential the support type requires (`missing_credential`); like other conflicts, only an administrator can override it, with a reason.

### Attendance (1.0.7)
- All attendance writes go through database functions; there are no insert/update/delete privileges on the tables, so history can't be edited from the app or the API.
- Times come from the database clock, never the device.
- Location evidence is off by default per organisation; when on, the worker must tick consent for that single clock action; the browser is asked for one position at that moment (no watch, no background tracking); only latitude, longitude and accuracy are kept. The audit log is redacted for attendance rows so locations are not copied there.
- Corrections require a reason, keep the previous value, record who made them and notify the worker.
- Workers can only report exception kinds they would know about, and only on their own confirmed shifts.

### Checklists (1.0.8)
- Templates are read by managers and written by administrators only; workers never read templates, only the snapshot on a shift they are confirmed on (offered workers see nothing).
- Answers are written only through `save_checklist_response`, which checks the worker is confirmed and clocked in, enforces explanations and credential-restricted tasks; the audit log keeps who/when but not observation text.

### Progress notes (1.0.9)
- Readable only by the author and the organisation's administrators/coordinators — never by other workers or other providers. All writes go through database functions.
- Submitted and approved content can't be overwritten: a trigger blocks content changes outside `amend_progress_note`, which stores the previous text, the reason and who changed it.
- Note text and amendments are excluded from the audit log (who/when is kept).
- **AI note assistant — not connected.** The organisation flag only shows where it will appear. Before connecting any provider: privacy impact assessment, Australian data residency, a data-processing agreement, and use of `src/lib/ai/redact.ts` on every request. The assistant may only suggest wording and flag gaps; it must not add facts, events, medication, diagnoses or behaviours; suggestions sit beside the worker's own text and nothing is applied or submitted without the worker accepting it.

### Rostering alerts (1.3.0)
- Who is alerted is decided in the database, never by the client: configured contacts (or, if none, everyone who can allocate at that house), each re-checked for an active membership, the permission and location scope at the moment of sending.
- A worker can only withdraw from their own assigned or accepted allocation, before it starts and before clocking in. The allocation is kept with who, when and why, and the change is audited.
- Only `shifts.allocate` (or `shifts.view_all` for people who were alerted) can acknowledge a vacancy; only `shifts.allocate` can close one, with a reason. Both are scoped to the shift's location. Workers and other organisations cannot read vacancies, their history or the contacts.
- Changing the contacts is a step-up action. The alert history is append-only.
- Alert text includes the shift time, house, worker name and reason. It never includes participant names, addresses or health details, so it is suitable for a locked phone screen when push delivery is added.
- Reading a notification is not acknowledgement: only "I'm handling this" stops escalation. Notification preferences cannot switch off these alerts (there are no per-type preferences yet).
- Push delivery is not part of this release. Nothing is sent outside CareRoster.

## Known risks and follow-ups
1. **Leaked-password protection, MFA and rate limits** are Supabase project settings. Turn them on before go-live (see DEPLOYMENT.md).
2. **Certificate document uploads** are not built yet. When they are, they need a *private* bucket (unlike logos) with signed URLs.
3. **Invitation emails** are not sent automatically yet. Administrators copy the link and send it themselves. Automatic sending needs SMTP plus a server-side sender.
4. **Data retention and deletion** (APP 11.2) are not implemented yet. You need a policy for how long discharged participants' records are kept.
5. **Audit log reads** of sensitive participant data aren't logged (only writes are). If you need access logging, add an RPC-mediated read path.
6. **A security review / penetration test** should happen before production use with real participants.

### Custom roles (1.1.0)
- Access rules call `private.has_permission(org, key)` (or the set form `private.orgs_with_permission(key)` for read rules). A member's permissions come from their role's `role_permissions`; a deactivated role grants nothing.
- Roles and role permissions have no write privileges for users; changes go through `create_role`, `update_role`, `set_role_active`, `set_role_permissions` and `assign_member_role`, which check `roles.manage` / `users.manage`.
- Escalation rules, enforced in the database (including direct table updates through a trigger on `organisation_memberships`): the giver must hold every permission of a role they assign or invite to (self-service permissions excepted, as they only reach the holder's own records); only an Administrator can grant or remove the Administrator role; nobody can edit their own role's permissions or change their own role; nobody can change, suspend or remove someone whose role has permissions they lack; the last active Administrator still cannot be removed.
- Accepting an invitation is exempt from the giver check (it was checked when the invitation was created) through a transaction-local setting that only `accept_invitation` sets.
- Roles cannot cross organisations: memberships and invitations reference roles through composite foreign keys `(organisation_id, role_id)`.
- "Preview as role" is computed in the browser from the permissions on screen; it does not impersonate anyone and grants nothing.
- The escalation and visibility tests were mutation-checked: letting `can_grant_role` always succeed fails 10 tests; opening the shift read rule to every member fails 6.
- `role_change_events` has no read policy on purpose (Supabase advisor note "RLS enabled, no policy"): history is read through `role_history`, which checks `roles.manage`.
- Location scopes are not part of 1.1.0; `private.can_manage` is no longer used by any rule. Location access arrived in 1.1.4.

### Invitation routing (1.1.1)
- `my_invitations()` lists open invitations only for the caller's own address and only once Supabase has verified it (`email_confirmed_at`). `accept_invitation_by_id` applies the same rule: a verified matching email is the proof of identity, the same proof the emailed link relies on. A wrong id and someone else's invitation give the same "not found" answer.
- Both accept paths share `private.complete_invitation`, which locks the invitation row, so two simultaneous requests cannot both succeed; it is not callable by users.
- Routing never trusts the URL to decide membership: the `next` address only decides which page to show; the database decides who joins what.
- Mutation-checked: dropping the verified-email or matching-email check fails 3 tests.

### House roster (1.1.8)
- `preview_house_pattern`, `publish_house_pattern`, `extend_house_pattern`, `change_house_pattern` and `end_house_pattern` are SECURITY DEFINER and check `shifts.manage` at the house, `shifts.allocate` when a worker is set, and `shifts.override_conflicts` when an override reason is given, all through `has_permission_at`, so location limits apply.
- Shifts are written to the existing tables, so their RLS, audit triggers and status rules are unchanged. Rescheduling goes through the existing `guard_shift_reschedule` trigger.
- Patterns are bounded: an end date is required, at most 366 days per publish, and extensions are capped at a year ahead.
- Shifts that have started, finished or been cancelled are excluded from bulk changes.
- `app.quiet_notifications` (transaction-local) suppresses per-shift notifications during bulk work. One summary is sent per affected worker.

### House teams and staffing (1.1.7)
- `house_assignments` and `house_staffing_requirements` are read-only to clients; RPCs `save_house_assignment`, `end_house_assignment`, `save_staffing_requirement`, `delete_staffing_requirement` check `houses.manage` at that location (`has_permission_at`).
- Read access: anyone holding `shifts.view_all`, `employees.view` or `houses.manage` for the location (`private.viewable_house_ids()`); employees also see their own assignments.
- `house_coverage` is SECURITY DEFINER and refuses callers who cannot view the house; it returns counts only.
- Assignments are never deleted through the app (ending keeps history); requirements can be removed.

### Document expiry (1.1.6)
- `document_compliance(org)` is SECURITY DEFINER but returns only:
  - employees the caller holds `documents.view` for (organisation-wide or through their locations)
  - restricted categories only with `documents.view_restricted`
  - nothing at all for anyone else.
- `private.send_document_reminders()` runs from pg_cron as the database owner. Execution is revoked from users. `document_reminders` has RLS on and no policies.

### Employee documents (1.1.5)
- Files live in the private `employee-documents` bucket (10 MB, PDF/PNG/JPEG only) at `<org>/<employee>/<uuid>.<ext>`. No public URLs: the download route reads the document row as the user (RLS) and redirects to a 60-second signed URL.
- Storage policies:
  - Insert only into a folder the caller may upload to: their own employee folder, or `documents.upload` for that employee (location-scoped).
  - No update policy, so files are never overwritten.
  - Read only when a visible `employee_documents` row points at the file, or for the uploader's own not-yet-recorded file.
  - Delete only the uploader's own file while no document uses it.
- `employee_documents` and `employee_document_events` are read-only to clients; every change goes through RPCs (`create_employee_document`, `submit_employee_document`, `update_document_draft`, `delete_document_draft`, `review_employee_document`, `save_document_category`).
- `create_employee_document` checks four things against `storage.objects` (as the definer):
  - the file belongs to the caller
  - its path matches the organisation and employee
  - its type matches its extension
  - its size is at most 10 MB
- The server then reads the file's first bytes (through a signed URL, as the user) and deletes the draft and the file if they aren't a real PDF, PNG or JPEG.
- Visibility:
  - The employee sees their own documents in categories marked visible to employees.
  - Managers need `documents.view` (location-scoped), plus `documents.view_restricted` for restricted categories.
  - Drafts are visible only to their uploader.
- Self-review is refused unless the reviewer holds the Administrator role.
- Malware scanning is not available on the current storage provider; downloads are served as attachments.

### Location access (1.1.4)
- `organisation_memberships.scope_all` (default true) and `membership_locations` hold someone's locations. 15 permissions are *location-scoped* (shift viewing, rostering, allocation, conflict overrides, participants, sensitive participant details, employees, availability, leave approval, attendance, checklist results, progress notes and their review). Every other permission stays organisation-wide.
- Read rules: organisation-wide holders match through `private.orgs_with_permission_unscoped(key)`; location-limited holders match only rows whose id is in `private.scoped_<kind>_ids(key)`, which joins through the record's location (a shift's service location; a participant's or employee's `*_locations` rows; notes, attendance and checklists through their shift). Records with no location are visible only to organisation-wide holders.
- Database functions check `private.has_permission_at(org, key, location)`. `save_shift` refuses a location outside the caller's scope for both the old and new location, so a shift cannot be moved out of (or into) someone else's houses.
- Escalation: `set_member_scope` and `set_invitation_scope` check `private.can_grant_scope`: a location-limited manager can only give out their own locations and cannot change anyone whose access is wider than theirs. A trigger on memberships enforces the same rule for role changes, suspensions and removals. Invitations created by a location-limited manager are limited to their locations by default (trigger), and accepting applies the invitation's locations.
- Nobody can change their own location access.

### Session checks (1.1.2)
- The proxy verifies the token signature (`getClaims`) only to send signed-out visitors to /login. It never redirects someone away from a page because they appear signed in: a correctly signed token can outlive a session that was ended elsewhere. Pages decide with `getUser()`, which asks the Auth server. Using the two checks for opposite redirects caused a /login ↔ /dashboard loop.

