# CareRoster platform expansion: assessment and plan (from v1.1.9)

Written 5 December 2026 for the "Enterprise platform expansion" brief. The brief named 1.1.8 as the baseline; GitHub `main` and production are on **1.1.9** (`a07f124`, deployed and checked on 5 Dec).

## 1. Existing architecture: what to reuse

| Brief asks for | Already in CareRoster | Decision |
|---|---|---|
| Tenancy | `organisations` + `organisation_memberships`; every tenant table carries `organisation_id` with composite foreign keys `(organisation_id, id)`; RLS default-deny on all 51 public tables (117 policies); writes through `SECURITY DEFINER` functions | **Reuse.** Extend with platform roles and suspension |
| Organisation roles | Per-organisation custom roles (`roles`, `role_permissions`, 34 permission keys); system roles Administrator / Coordinator / Support worker; location-scoped permissions (1.1.4); "you can only grant what you hold" rule | **Reuse.** Administrator = organisation superadmin (decided 5 Dec). The other brief roles become **templates** an organisation creates from, so there's no second role system |
| House manager restricted to houses | Location scopes per membership (`membership_locations`) | Reuse: the template plus a location scope |
| Audit | `audit_logs` per organisation via `audit_row` triggers; role change events | Reuse for organisation events; add a separate append-only **platform** audit log |
| Documents | Private bucket, folder-per-employee policies, draft → review states, events | Reuse for bulk document migration: imported files go through the same functions with status *Imported – verification required* |
| Rate limiting, security log | `check_rate_limit`, `private.security_events` (1.1.9) | Reuse |
| Notifications, cron | `notifications`, pg_cron | Reuse for sync and migration jobs |
| MFA | Supabase Auth TOTP is available; 0 factors enrolled in production | Use it: platform roles **require AAL2**, checked in the database from the JWT |

## 2. Security findings made during this assessment

| Finding | Evidence | Action |
|---|---|---|
| **Privilege escalation through membership rows.** A member with `users.manage` could change `user_id` on another member's row through the REST API, moving an Administrator membership to an account they control. The escalation trigger only checks `role_id` and `status` | Reproduced against the real migrations in PGlite: the update succeeded and the second account became `administrator`. In production, a custom role ("Human Resource manager") holds `users.manage` | **Fixed in Release A.** Membership `user_id` and `organisation_id` are now immutable; signed-in users can update only `status`, `role` and `role_id` (column grants); direct inserts by signed-in users are refused (all joins go through invitations or organisation creation). Production audit log: **0** past `user_id` or `organisation_id` changes, so it was never used |
| Role assignment itself | `sync_member_role` already blocks giving a role whose permissions you don't hold, and changing someone with more access | Kept; regression test added |

## 3. Proposed architecture

**Platform layer**, separate from organisations:
- `private.platform_admins (user_id, role, granted_by, granted_at, revoked_at, …)`, in the private schema, so it's unreachable through the API.
- Roles: `platform_readonly_admin` < `platform_support_admin` < `platform_superadmin`.
- `private.is_platform_admin(min_role)`: true only for an active grant **and** `aal2` in the JWT, i.e. MFA verified in this session.
- No sign-up, invitation or organisation role can create a platform role. The first superadmin is created once, by the operator in SQL, with `private.bootstrap_platform_superadmin(email)`. It isn't executable by API roles and refuses if a superadmin already exists. Further grants come only from a superadmin with MFA, giving a reason; the last superadmin can't be removed.
- Platform data is read only through aggregate functions (`platform_overview`, `platform_organisations`, `platform_organisation`). These return counts and organisation profile fields, never employee or participant names.
- **Organisation suspension:**
  - Active memberships move to a new status `org_suspended`, so all ~40 existing access checks, which require `status = 'active'`, deny access with no change to them.
  - Reactivation restores exactly the memberships that suspension changed. Individually suspended members stay suspended.
  - Nothing is deleted. Members see a "suspended" notice.
- **Platform audit log** `private.platform_audit_events`:
  - Append-only: a trigger refuses update and delete for everyone, including the owner.
  - Each event records actor, actor role, organisation, action, target, reason, metadata and outcome.
  - Suspension is also written to the organisation's own `audit_logs`, through the existing trigger, so its administrators can see it.
- **Just-in-time support access (Release B):**
  - `platform_support_sessions` records organisation, reason, scope (read-only by default), start, expiry (maximum 4 hours), revoked_at and grantor.
  - The platform admin reads through dedicated support functions that check an active session. It is **not** impersonation: the admin keeps their own identity, every action is logged with the session ID, and the organisation sees the sessions on its Audit page.
  - Write scope needs a second superadmin's approval, or the organisation's own approval.

**Organisation layer:** role templates in code:
- Organisation admin, Operations manager, House manager: available now.
- Payroll admin: arrives with the payroll permissions in Release G. Adding the permissions earlier would show switches that do nothing.

They are created through the existing `create_role` and `set_role_permissions`, so the "only what you hold" rule applies.

**Migration framework (C–E):**
- Staging tables `migration_batches` and `migration_rows`, holding raw JSON, mapped JSON, validation, decision and the created record's ID.
- The mapping engine runs in TypeScript, so it can be unit-tested. It uses, in order: exact match → case and punctuation folding → synonym dictionary → token similarity. Every suggestion records its method and confidence.
- Anything ambiguous needs human confirmation. Mapping templates are per organisation.
- Import runs in database transactions per chunk, with batch IDs on every created row (`source_batch_id` columns, added additively). Rollback removes only rows from that batch that haven't been changed since; anything edited later is listed rather than reverted.
- **AI suggestions are off by default.** Sending column names and sample values to an outside AI provider needs an approved privacy architecture (an earlier instruction). If enabled, only header names are sent, never values.

**Bulk document migration (D):**
- ZIP files are processed on the server in a streaming unzipper with limits: total size, file count, depth, compression ratio (zip-bomb guard), and path normalisation (no `..` or absolute paths).
- File types are checked by magic bytes; each file is uploaded through the existing document functions with status *Imported – verification required*.
- **Malware scanning:** no free, reliable scanner runs on Vercel functions. Files are held out of the review queue until verified, and a scanner (for example ClamAV on a worker) is listed as a decision for the operator, not faked.

**Integrations (F–G):**
- `integration_connections` per organisation, with a provider registry in code.
- OAuth 2.0 authorisation code with PKCE and a `state` value bound to the user and organisation in a short-lived signed cookie.
- Tokens encrypted with AES-256-GCM using a server-only key (`INTEGRATIONS_ENCRYPTION_KEY`, Vercel Sensitive), stored as ciphertext. Refresh with rotation; disconnect revokes at Xero.
- **Xero, verified 5 Dec 2026:**
  - Apps created on or after 2 March 2026 must use granular scopes. The payroll scopes are `payroll.employees`, `payroll.timesheets` and `payroll.settings`, with `.read` variants, plus `offline_access`.
  - The AU Payroll API has a Timesheets resource with approve endpoints.
  - New apps start on a free tier with usage-based pricing above it. The operator must create the Xero developer app (CareRoster owns it) and set its client ID and secret in Vercel; nothing is built against guessed endpoints.
  - Exact endpoints and limits are re-verified at the start of Release F.

**Feature flags (H):** `feature_flags` (key, default, kill switch) and `feature_flag_overrides` (organisation or user, with schedule and percentage), evaluated on the server; every change goes to the platform audit log. Flags never grant permissions.

**Monitoring (I):** aggregate counts from the database plus links to the Vercel and Supabase dashboards; no duplicate monitoring service.

## 4. Release sequence (versions follow the existing rule: patch 1–9, then minor)

| Release | Version | Contents |
|---|---|---|
| A | **1.2.0** | Membership escalation fix; platform roles + MFA; bootstrap; `/platform` overview, organisations (search, filter, profile, statistics), suspend/reactivate with reason, platform admins, platform audit log; organisation role templates; suspended-organisation notice |
| B | 1.2.1 | Just-in-time support sessions (read-only default, write with second approval, expiry, revocation, banner, organisation-visible log); three-organisation isolation test matrix over every tenant table, storage and RPCs |
| C | 1.2.2 | Migration Centre: CSV/XLSX upload, parsing, mapping engine with confidence, templates, validation report and failed-row download, duplicate detection, staging → approve → import → reconcile; employees and participants |
| D | 1.2.3 | Bulk employee document ZIP migration |
| — | 1.2.4 | (Shipped out of sequence) In-app document preview, `docs/DOCUMENT_PREVIEW.md` |
| E | 1.2.5 | Houses, assignments, historical rosters and attendance (marked as imported, original authors and dates kept); rollback |
| F | 1.2.6 | Integrations Centre, OAuth framework, encrypted tokens, Xero connect / tenant select / disconnect |
| G | 1.2.7 | Payroll permissions and template; Xero employee matching; timesheet approval → earnings-rate mapping → preview → sync (no pay runs, no payments) |
| H | 1.2.8 | Feature flags and release management |
| I | 1.2.9 | Platform monitoring: storage, database size, integration and migration health, subscriptions once billing exists (no figures invented before then) |
| J | 1.3.0 | Final hardening, performance, production validation |

After J: HR Policies & Acknowledgement as 1.3.1–1.3.5 (`docs/POLICIES_PLAN.md`).

## 5. Compatibility risks

| Risk | Mitigation |
|---|---|
| Restricting membership column updates could break an existing path | The app only updates `status` (`settings/actions.ts`); role changes go through `assign_member_role` (a definer function, unaffected); all 271 existing tests must still pass |
| New membership status value | Added in its own migration (enum rule). Code that lists statuses treats it as "suspended by platform" |
| Suspension of the only organisation | Platform admins are separate from organisation membership, so the platform remains reachable |
| MFA availability | TOTP is part of Supabase Auth on every plan. If the project has it switched off, platform pages explain that and the database still refuses access without AAL2 |
| Xero costs and permissions | Operator decision before Release F; nothing is assumed |
| Malware scanning | **Decided for Release D (1.2.3): no scanner.** There is no free, reliable scanner that runs on Vercel functions. Imported files are type-checked by content, size-limited, held as "Imported – verification required" and labelled as not scanned. Adding one (for example ClamAV on a separate worker, or a paid scanning API) remains an operator decision and cost |
| Imported historical data under the Privacy Act | Import keeps the source and original dates, and imports only mapped fields; unmapped columns are kept in staging for the batch's retention period, then purged |
