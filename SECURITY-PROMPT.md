# CareRoster — 27-point security review

Maintained with each release. **Last reviewed: 5 December 2026, version 1.2.1.**

Rules for this document:
- A check passes only with evidence. A related package or setting existing is not evidence.
- "Test performed" names an automated test or a recorded manual check.
- This is an engineering review, **not** a certification or a claim of compliance with the Privacy Act 1988 (Cth), the APPs or the NDIS Practice Standards.

Status key: **Pass** · **Partial** (works, with a known gap) · **Fail** · **N/A**

| # | Check | Status |
|---|---|---|
| 01 | Authentication security | Partial |
| 02 | Hide API keys and secrets | Pass |
| 03 | Secure database and enforce RLS | Pass |
| 04 | Enforce HTTPS | Pass |
| 05 | Secure password hashing | Pass |
| 06 | Server-side input validation | Pass |
| 07 | Cross-site scripting protection | Partial |
| 08 | Production debug mode disabled | Pass |
| 09 | Protected administrator routes | Pass |
| 10 | Parameterised queries and safe database access | Pass |
| 11 | Secure environment variables | Pass |
| 12 | Rate limiting | Partial |
| 13 | Restrictive CORS | Pass |
| 14 | Security headers | Pass |
| 15 | Secure cookie configuration | Partial |
| 16 | CSRF protection | Pass |
| 17 | Expiring, single-use password-reset links | Partial |
| 18 | Secure upload limits and validation | Pass |
| 19 | Server-side verification of prices and financial values | N/A |
| 20 | Dependency vulnerability updates | Pass |
| 21 | Remove unnecessary packages | Pass |
| 22 | Prevent exposure of sensitive files | Pass |
| 23 | Scan Git history for secrets | Pass |
| 24 | Revoke and rotate exposed credentials | N/A |
| 25 | Full security review | Partial |
| 26 | Suspicious activity logging | Partial |
| 27 | Security testing and documented reporting | Pass |

---

### 01 Authentication security — Partial
- **Evidence:** Supabase Auth with email confirmation. Every page and action re-checks the user with the Auth server (`getUser()` in `lib/auth/session.ts`), so a revoked session stops working. The proxy only uses local JWT verification to send signed-out visitors to sign in. Sign-in errors don't reveal whether an account exists. Passwords need at least 10 characters with a letter and a number.
- **Risk:**
  - Since 1.2.0, platform administrators must verify with TOTP MFA, enforced in the database through the JWT `aal` claim.
  - Organisation administrators still have no MFA.
  - Leaked-password protection is off in Supabase.
- **Remediation:** Turn on leaked-password protection (configuration). Offer, then require, TOTP for organisation administrators (planned).
- **Code change required:** Yes (MFA). **Production configuration required:** Yes (leaked passwords).
- **Test performed:** `e2e/public.spec.ts` (23 protected routes redirect when signed out); `tests/db/security.test.ts` (anon can't read tables or call RPCs); Supabase security advisor run on 5 Dec 2026.

### 02 Hide API keys and secrets — Pass
- **Evidence:** The browser only gets the Supabase URL and the publishable key, which grants nothing beyond RLS (`lib/env.ts`). No service-role or secret key exists anywhere in the app. `.env*` is git-ignored except `.env.example`.
- **Risk:** Low.
- **Remediation:** None. Keep any future secret (email provider, `RATE_LIMIT_SECRET`) server-only, without the `NEXT_PUBLIC_` prefix.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** `git ls-files` review; history scan (check 23).

### 03 Secure database and enforce RLS — Pass
- **Evidence:** RLS is on for every table, with default deny. Writes go through `SECURITY DEFINER` functions with `search_path = ''` and explicit permission checks. Composite foreign keys `(organisation_id, id)` stop cross-tenant references. Helper functions live in the non-exposed `private` schema. The two tables with RLS and no policies (`document_reminders`, `role_change_events`) are deliberately unreadable through the API.
- **Risk:** Low. The Supabase advisor lists 63 definer functions callable by signed-in users; this is by design and each checks permissions.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** 19 database test files (`tests/db/*.test.ts`, PGlite, real migrations, acting as real users). These include tenant isolation (`security.test.ts`, `visibility.test.ts`), location scopes (`location-scopes.test.ts`) and document access (`employee-documents.test.ts`).

### 04 Enforce HTTPS — Pass
- **Evidence:** Vercel serves HTTPS only, with `strict-transport-security: max-age=63072000; includeSubDomains; preload` (live response, 4 Dec 2026). The CSP now adds `upgrade-insecure-requests`. Supabase is HTTPS-only.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Live response headers via the Vercel fetch tool; unit test `src/lib/security-headers.test.ts`.

### 05 Secure password hashing — Pass
- **Evidence:** CareRoster never handles password hashes. Supabase Auth stores them with bcrypt. The app only passes the password to `signInWithPassword` and `signUp` over HTTPS.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Code review of `(auth)/actions.ts`; no password column in any migration.

### 06 Server-side input validation — Pass
- **Evidence:** Server actions validate with Zod on the server, even where the browser also validated. Database functions validate again, and CHECK constraints are the final layer. In 1.1.9 the one action that took an unchecked ID (`markNotificationRead`) now validates it as a UUID.
- **Risk:** Low.
- **Remediation:** Keep the rule for new actions.
- **Code change required:** Done in 1.1.9. **Production configuration required:** No.
- **Test performed:** `src/lib/validation/*.test.ts`; database tests exercise invalid inputs through the real functions.

### 07 Cross-site scripting protection — Partial
- **Evidence:** React escapes all output. There is no `dangerouslySetInnerHTML`, `eval` or `new Function` in `src` (grep, 5 Dec 2026). The 1.1.9 CSP blocks plugins, `<base>` hijacking, framing and off-site form posts, and limits network calls to this site and our Supabase project.
- **Risk:** Medium-low. Partial Prerendering can't use nonces, so the CSP still allows inline scripts (`'unsafe-inline'`). The session cookie isn't HttpOnly (check 15), so an XSS bug would expose the session.
- **Remediation:** Evaluate Next.js hash-based CSP (SRI) to drop `'unsafe-inline'` once it's stable for Turbopack builds.
- **Code change required:** Done for the CSP; further work optional. **Production configuration required:** No.
- **Test performed:** `e2e/public.spec.ts` checks the CSP header and that the sign-in page runs with no CSP violations. A manual Playwright run of the dashboard, roster, houses and the full upload journey also found none.

### 08 Production debug mode disabled — Pass
- **Evidence:** `next start` production builds. No source maps are shipped to browsers (no `.map` files in `.next/static`, and `productionBrowserSourceMaps` isn't set). The `x-powered-by` header is removed in 1.1.9. Error pages show a reference number, never a stack trace (`(app)/error.tsx`). Database errors are mapped to generic messages (`dbErrorMessage`).
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** Done (header). **Production configuration required:** No.
- **Test performed:** Build output inspection; E2E header test (`x-powered-by` absent).

### 09 Protected administrator routes — Pass
- **Correction:** 1.1.9 rated this Pass, but the 1.2.0 assessment found a gap.
  - A `users.manage` holder could change `user_id` on an Administrator's membership row through the API, handing that access to another account.
  - Reproduced against the real migrations and fixed in 1.2.0: the membership person and organisation are immutable, and column grants apply.
  - The production audit log shows it was never used.
- **Evidence:**
  - Settings, roles and users pages check permissions on the server (`requirePermission`). The database functions behind them check again (`has_permission`). Hiding menu items is never the control. The last administrator can't be demoted.
  - Platform pages (`/platform`) need a platform role **and** an MFA-verified session, checked by the page and again by every database function. Non-platform users get "Page not found".
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:**
  - `tests/db/roles.test.ts`;
  - `tests/db/security.test.ts` (coordinators can't create employees or read the audit log; users can't change their own role);
  - `tests/db/platform.test.ts` (19 tests: repointing refused for every caller, MFA required, roles not obtainable through organisations, bootstrap once only).

### 10 Parameterised queries and safe database access — Pass
- **Evidence:** All access goes through supabase-js and PostgREST (parameterised) or RPCs. No SQL is assembled from strings in the app. `plpgsql` functions use parameters, and `format()` only with `%I`/`%L`.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Code review; database tests.

### 11 Secure environment variables — Pass
- **Evidence:** Vercel stores the environment variables. Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are public by design. Nothing secret is in the repository.
- **Risk:** Low.
- **Remediation:** Optionally add `RATE_LIMIT_SECRET` as a sensitive, server-only variable (see 12).
- **Code change required:** No. **Production configuration required:** Optional.
- **Test performed:** Repository and history scan.

### 12 Rate limiting — Partial
- **Evidence:** New in 1.1.9 (migration 0030):
  - Sign-in is limited to 8 attempts per account per IP address and 40 per IP address, each per 15 minutes.
  - Sign-up is limited to 6 per IP address per hour.
  - Password reset is limited to 3 per account per IP address and 10 per IP address, each per hour.
  - Counters are keyed by SHA-256 hashes; raw IPs and emails are never stored.
  - Supabase Auth's own limits still apply to direct API calls.
- **Risk:** Medium-low:
  - Without `RATE_LIMIT_SECRET`, someone who knows a person's IP address and email could work out their counter key and lock them out for 15 minutes.
  - Authenticated API calls aren't rate-limited by the app.
- **Remediation:** Set `RATE_LIMIT_SECRET` (configuration). Consider Vercel Firewall rate-limit rules for API bursts.
- **Code change required:** Done. **Production configuration required:** Recommended.
- **Test performed:** `tests/db/rate-limits.test.ts` (6 tests: limit and wait time, separate keys, window reset, input validation, logging, counters unreadable by anon and signed-in users).

### 13 Restrictive CORS — Pass
- **Evidence:**
  - The app sets no CORS headers itself.
  - Vercel adds `access-control-allow-origin: *` to **prerendered public pages** (seen on `/login` in production, 5 Dec 2026, and on the 1.1.8 deployment too). A wildcard origin never allows credentials, so another site can read only what any signed-out visitor sees. Signed-in, per-user pages are rendered per request and can't be read cross-origin with the user's cookies.
  - Server actions are POSTs that Next.js accepts only from the same origin.
  - Supabase's own CORS applies to its API, which RLS and the publishable key protect.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Header review; check 16.

### 14 Security headers — Pass (was Fail before 1.1.9)
- **Evidence:** Every response now carries:
  - Content-Security-Policy, including `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`, and `connect-src` limited to this site and our Supabase project;
  - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`;
  - `Permissions-Policy`: camera, microphone, payment and USB off; location limited to this site;
  - `Cross-Origin-Opener-Policy: same-origin`;
  - HSTS from Vercel.
- **Risk:** Low. Before this release the app could be framed for clickjacking.
- **Remediation:** None.
- **Code change required:** Done (`src/lib/security-headers.ts`, `next.config.ts`). **Production configuration required:** No.
- **Test performed:** 5 unit tests; 4 E2E tests at desktop and mobile; production check after deployment (see the release report).

### 15 Secure cookie configuration — Partial
- **Evidence:** In 1.1.9 the session cookies are `Secure` in production, plus `SameSite=Lax` and `Path=/` (`lib/supabase/cookie-options.ts`, used by all three Supabase clients).
- **Risk:** Medium-low. The cookies are **not HttpOnly**, by the `@supabase/ssr` design, because the browser client needs the access token for live notifications and direct uploads. Earlier docs wrongly said HTTP-only; corrected. Access tokens are short-lived, and refresh tokens rotate.
- **Remediation:** Moving uploads to server-issued signed upload URLs, and realtime to a server-relayed channel, would let the cookie become HttpOnly. Tracked as a recommendation.
- **Code change required:** Done (`Secure`); optional larger change. **Production configuration required:** No.
- **Test performed:** Code review; unit-tested headers; browser journey of the upload works with the new options.

### 16 CSRF protection — Pass
- **Evidence:**
  - All changes go through Next.js server actions. These accept only POST, compare the `Origin` header with the host, and use unguessable action IDs.
  - The cookies are `SameSite=Lax`.
  - The two GET route handlers only read (calendar feed, document download).
  - The CSP `form-action 'self'` stops forms posting elsewhere.
  - `auth/confirm` uses Supabase's one-time token or PKCE code.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Code review of route handlers; E2E confirms the calendar feed refuses signed-out requests.

### 17 Expiring, single-use password-reset links — Partial
- **Evidence:** Reset uses Supabase's one-time token, verified server-side in `auth/confirm/route.ts`, with the same response whether or not the account exists. Supabase tokens are single-use and expire after one hour by default.
- **Risk:** Low. The expiry setting can't be read through the available tools, so it isn't verified here.
- **Remediation:** Confirm "Email OTP expiration" is 3600 seconds or less in the Supabase dashboard.
- **Code change required:** No. **Production configuration required:** Verify.
- **Test performed:** Code review; rate limit on reset requests (check 12).

### 18 Secure upload limits and validation — Pass
- **Evidence:**
  - PDF, PNG and JPEG only, up to 10 MB, enforced by the private bucket (`employee-documents`: allowed MIME types and 10 MB limit).
  - Checked again in `create_employee_document` (type, size, extension, folder, uploader).
  - The file's real content is checked on the server (magic bytes), and since 1.1.9 also in the browser before uploading.
  - Uploads never overwrite (`x-upsert: false`), and a path can belong to only one record (unique `storage_path`).
  - No public URLs: downloads use 60-second signed links after an RLS-checked lookup.
  - Storage upload ≠ approval: documents go draft → submitted → under review → approved or rejected, with every step in `employee_document_events`.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:**
  - `tests/db/employee-documents.test.ts`: folder enforcement, no overwrite, permissions, review history;
  - `src/lib/upload.test.ts` and `src/lib/documents.test.ts`;
  - a Playwright journey: a renamed text file is refused before upload, a 3 MB PDF uploads with `x-upsert: false`, and there are no CSP violations;
  - a rolled-back production check in 1.1.5.

### 19 Server-side verification of prices and financial values — N/A
- **Evidence:** CareRoster has no prices, payments, invoices or claims yet.
- **Risk:** None now.
- **Remediation:** When billing or NDIS claiming is added, compute every amount on the server from trusted rates.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Schema review (no financial tables).

### 20 Dependency vulnerability updates — Pass
- **Evidence:** `npm audit` found 0 vulnerabilities in production and development dependencies (5 Dec 2026).
- **Risk:** Low.
- **Remediation:** Run `npm audit` at each release; consider Dependabot.
- **Code change required:** No. **Production configuration required:** Optional (Dependabot).
- **Test performed:** `npm audit`.

### 21 Remove unnecessary packages — Pass
- **Evidence:** There are 28 runtime dependencies, each in use (UI, forms, dates, calendar, Supabase). 1.1.9 adds none. `detect-secrets` was used only in the review environment and isn't a project dependency.
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** `package.json` review.

### 22 Prevent exposure of sensitive files — Pass
- **Evidence:**
  - `public/` holds only 5 SVG icons.
  - Next.js serves nothing outside `public/` and the build output; `.env*` is git-ignored.
  - No source maps are shipped.
  - Employee documents are never public (check 18).
  - The logo bucket is public by design (logos only).
- **Risk:** Low.
- **Remediation:** None.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** Directory and build review.

### 23 Scan Git history for secrets — Pass
- **Evidence:** All 27 commits, about 57,700 lines of history, were scanned with `detect-secrets` (5 Dec 2026). It reported 567 hits: 564 are `package-lock.json` integrity hashes and 3 are test passwords in a validation test. Explicit patterns (Supabase secret keys, private keys, Google client secrets, AWS keys, GitHub tokens) found 0.
- **Risk:** Low.
- **Remediation:** Repeat at each release; consider a pre-commit secret scanner.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** `detect-secrets scan` over `git log --all -p`.

### 24 Revoke and rotate exposed credentials — N/A
- **Evidence:** No credential has been found exposed (check 23). A Google OAuth *client ID* was pasted in a chat earlier; client IDs are public by design, and the client secret was never shared.
- **Risk:** None known.
- **Remediation:** If a secret is ever exposed: revoke it at the provider, issue a new one, update Vercel, and record the event here.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** History scan.

### 25 Full security review — Partial
- **Evidence:** This document plus `docs/AUDIT-2026-12.md`. The review covers code, database, configuration, headers, dependencies, history and multi-tenant tests.
- **Risk:** It's an internal engineering review: there's been no external penetration test or Privacy Impact Assessment.
- **Remediation:** Commission an independent penetration test and a PIA before onboarding providers with real participant data at scale.
- **Code change required:** No. **Production configuration required:** No.
- **Test performed:** As listed per check.

### 26 Suspicious activity logging — Partial
- **Evidence:**
  - New in 1.1.9: tripped rate limits are written to `private.security_events`, which isn't reachable through the API and stores only the first 12 characters of the hashed key.
  - Rate-limit and upload events are also logged as structured JSON in Vercel logs, without identifiers.
  - The audit log already records changes to roles, permissions, membership, shifts, documents and attendance, including override reasons.
  - Since 1.2.0, platform actions (suspension, reactivation, platform role grants and removals) go to an append-only platform audit log that nobody can edit, delete or truncate.
  - Since 1.2.1, every support session start, approval and end, every section support opens, and every support change is logged there too, and shown to the organisation.
- **Risk:** Medium-low:
  - Reads of sensitive participant information aren't logged individually.
  - Failed sign-ins below the limit aren't logged by the app; they appear in Supabase Auth logs.
  - There are no alerts.
- **Remediation:** Add access logging for sensitive participant records, plus a weekly review query or alert on `security_events`.
- **Code change required:** Partly done. **Production configuration required:** Optional (log drain or alerts).
- **Test performed:** `tests/db/rate-limits.test.ts` (one event per tripped window, log unreadable through the API).

### 27 Security testing and documented reporting — Pass
- **Evidence:** Automated:
  - Vitest unit and database tests, including tenant isolation, role escalation, storage access, invalid files and rate limits;
  - Playwright public journeys and header checks at desktop and mobile sizes;
  - axe accessibility checks.

  Reported in `docs/TESTING.md` and here, and run in CI on every push.
- **Risk:** Low.
- **Remediation:** Add signed-in browser journeys against a separate test Supabase project (needs a test project; see Deployment).
- **Code change required:** No. **Production configuration required:** Optional (test project).
- **Test performed:** CI run for this release.

---

## Multi-tenant checks (section 6.1 of the brief)

| Requirement | Evidence |
|---|---|
| Organisation A can't read Organisation B's data | `isolation-matrix.test.ts` (1.2.1): three organisations; **every** one of the 48 `organisation_id` tables (found from the schema) has 0 cross-tenant reads for administrators and workers, and 0 rows changed by cross-tenant update or delete. Also `security.test.ts`; foreign keys refuse cross-tenant references |
| Employees can't read unauthorised participants | `visibility.test.ts`: workers see participants only while allocated; sensitive info only while assigned or accepted |
| House managers can't reach other houses | `location-scopes.test.ts`, `house-teams.test.ts`, `house-roster.test.ts` (location-scoped permissions) |
| Users can't change their own role | `roles.test.ts`, `security.test.ts` (role changes only through `assign_member_role`, which checks `users.manage` and protects the last administrator) |
| Changing record IDs doesn't bypass permissions | All reads use RLS; all writes re-check the record's organisation and location in the function; E2E covers protected URLs with random IDs |
| API enforces the same permissions as the screen | Every permission the interface checks is re-checked in the database |
| Background jobs respect tenants | `send_document_reminders` runs per organisation and writes notifications only to that organisation's members (`document-expiry.test.ts`) |
| Storage access restricted | `employee-documents.test.ts`: folder per organisation/employee, owner-only writes, reads only via document RLS |

## Sensitive information (section 6.2)

| Data | Control |
|---|---|
| Participant support, health, medication, behaviour, risk, emergency contacts | Separate `participant_sensitive_info` and contacts tables; managers by permission; workers only while assigned or accepted on a current shift; the audit log records which fields changed, never their values |
| Employee identity documents, screening checks, qualifications | Private storage; category flags `restricted` (needs `documents.view_restricted`) and `employee_can_view`; signed 60-second links |
| Employment information | `employees.view` permission, location-scoped |
| Financial records | None held yet |
