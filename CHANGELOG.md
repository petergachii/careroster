# CareRoster — Changelog

## Version numbering

Every completed stage (and every later update) is released as the next version:
`1.0.1, 1.0.2 … 1.0.9`, then `1.1.0, 1.1.1 … 1.1.9`, then `1.2.0`, and so on.
The last number counts 1–9; after 9 the middle number goes up and the last returns to 0.

- `npm run version:next` prints the next number; `npm run version:next -- --write` sets it in `package.json`.
- Each release is a git tag (`v1.0.7`) on the commit that went to production.
- The running version is shown at the bottom of the sidebar.

## 1.3.0 — Rostering alerts (17 Dec 2026)
- **"Can't attend"** (My shifts → shift): a worker rostered on a shift can tell their coordinator they can't work it, up to the start and before clocking in. A reason is required. Their allocation is kept and marked *Can't attend* (it's never deleted), and the shift goes back to unfilled. If the shift starts soon (2 hours by default), they're asked to phone too, with the rostering number shown.
- **Cover needed.** Each one opens a cover request. It is **urgent** when the shift starts within 24 hours, otherwise **high**, and becomes urgent automatically as the shift gets close. A coordinator taking a worker off a shift that starts within that window opens one too.
- **Who is alerted** (Settings → Rostering alerts, needs Settings): primary, secondary, backup and management contacts, for all houses or one house. Each must be able to allocate workers (management may instead be able to view the roster). This is checked when saved and again whenever an alert is sent. If nobody is set up, everyone who can allocate at that house is alerted. Changing the contacts needs a fresh passkey check once passkeys apply.
- **Escalation.** Primary contacts are alerted first. Anyone without a response is followed by the next step after 10 minutes (urgent) or 30 minutes (high), and empty steps are skipped. Management is reminded every 30 minutes about urgent shifts until someone acts. Everything stops when anyone presses **I'm handling this**, when the shift is filled or cancelled, or when it's closed with a reason. All timings can be changed.
- **Seeing it.** A new *Cover needed* page (Roster) and a cover panel on the shift page, with each request's alert history. A red banner appears for people alerted about an urgent shift that nobody has taken on. Notifications are marked *Urgent* or *High* and can be acknowledged from the list. Urgent pop-ups stay until dismissed. The bell now rings only for high and urgent notifications. Marking notifications as read never acknowledges a cover request.
- **Cancellations** by an administrator also alert the rostering team, and every cancellation notice is high priority.
- Accept and decline notices for allocations made without a recorded allocator now go to people who can allocate at that house, not to everyone with the Administrator role.
- A worker who withdrew can be offered the shift again.
- Alerts contain the shift time, house, worker and reason, never participant names or details. Push notifications to phones come in a later release.

Migrations 0047–0048. 18 new database tests.

## 1.2.9 — Progress note before clock-out (14 Dec 2026)
- **New setting** (Settings → Attendance, administrators): *Require progress notes before clock-out*. Off by default, so nothing changes until an administrator turns it on.
- When it's on, a worker can't clock out until they've **submitted** a progress note for every participant on the shift. A draft doesn't count. The check runs in the database, so it applies on the web and in the CareRoster Worker app.
- If the note can't be written now (for example, an emergency), the worker can **ask a coordinator to approve** clocking out without it. Coordinators are notified. The request appears in the shift's Exceptions as "Clock-out without a progress note". Approving it needs a short note, is recorded on the exception and in the shift timeline, and is audited. Until it's approved, clock-out stays blocked.
- New database functions for the mobile app: `my_clock_out_requirements` (whether a note is required, which participants are missing one, and the request status), `request_clock_out_note_exception` and `approve_clock_out_note_exception`.

Migrations 0045–0046. 9 new database tests.

## 1.2.8 — Remove an employee (11 Dec 2026)
- **Remove** (employee page, needs Users & permissions) goes beyond deactivating. It shows what will happen first, and asks for a reason and the employee's full name typed out. Once passkeys apply, it also needs a fresh passkey check. You can't remove yourself.
- **Access is revoked straight away:** their membership of the organisation, the link between their login and the employee record, open invitations and their notifications. If they don't belong to another organisation, every session is ended. Their CareRoster login itself is theirs and isn't deleted.
- **Future shifts are unassigned**, and the people who roster are told they need cover. House teams, locations, preferred-worker links, availability and upcoming leave are cleared. Staff documents, qualifications and certifications are deleted, including the files.
- **No work history** (added by mistake, never worked): the employee record is deleted completely.
- **With work history:** past shifts, attendance, progress notes and checklists stay, because they are participants' and the organisation's NDIS records. The employee record stays read-only and hidden from lists and pickers (see Employees → Removed). Contact details are cleared. Name, address, role and worker-screening details stay, because registered providers must keep a worker-screening record for 7 years. After 7 years the record is anonymised automatically.
- A removed record can't be edited, reactivated, re-linked or given new work. If the person is invited again later, they get a new record.
- The audit log records each removal (reason and counts). The automatic entries made during removal record which fields changed, not their values.

Migration 0044. 16 new database tests.

## 1.2.7 — Simpler navigation (11 Dec 2026)
- **Grouped sidebar.** Dashboard, Roster, My shifts, then expandable **Houses** (All houses, Participants, Progress notes, Incidents, Complaints, Feedback), **Workforce** (Employees, Policies, Leave & availability, Staff documents), My profile, and expandable **Settings** (Organisation, Users & permissions and every settings section).
- Groups open and close from their header. The group holding the current page stays open after a refresh or a direct link, and the current page is marked. Your open/closed choices are remembered on this device. Works with the keyboard and screen readers. The phone drawer closes with Escape or the backdrop.
- **Notifications are reached from the bell** in the top bar (and the Alerts tab on phones for support workers), not the sidebar. When a new notification arrives, the bell gives one short swing. It doesn't swing for notifications that were already unread, and it doesn't move at all if your device asks for reduced motion.
- **Leave & availability** is the existing Availability page (availability, leave requests and approvals). **Staff documents** is the existing Document expiry page. No routes changed.
- **Incidents, Complaints, Feedback and Policies** are listed and marked "Soon". Their pages say plainly that the module isn't built yet and what it will do. They hold no records.
- My profile links to Sign-in and security (passkeys).
- Menus follow each person's permissions as before; every page and database call still checks permissions on its own.

## 1.2.6 — Passkeys (11 Dec 2026)
- **Password plus passkey for every account.** After the password, people confirm with a passkey on their phone, computer or security key (Face ID, Touch ID, Windows Hello, a device PIN or the key's PIN). The check happens on the device; CareRoster stores only the public key Supabase Auth keeps for the passkey.
- **Organisations choose when passkeys become required** (Settings → Sign-in security): a date for high-access roles and a date for everyone, 1–30 days ahead, with notifications to everyone affected. Until a date arrives nothing changes. A coverage table shows who has set one up.
- **Enforced by the database, not the screens.** After the date, the Data API refuses requests from sessions that weren't confirmed with a passkey, and high-access permissions, employee files and platform functions need one too.
- **High-impact changes ask again.** Changing users, roles or permissions, settings, imports, audit access and document review need a passkey check from the last 15 minutes (5–60, set by the platform). A "Confirm with passkey" prompt appears on those pages.
- **Sign-in and security page** for everyone (account menu): add and remove passkeys, see where you're signed in, sign out other devices, and recent security activity.
- **Lost device:** an organisation administrator (or, if there isn't one who can help, CareRoster support) can reset someone's passkey with a reason. It removes the passkeys, ends every session, notifies the person and is logged; it grants no access.
- **Platform staff** keep their authenticator app until a platform date, then need a passkey.
- Authenticator-app codes still work as a second step until a passkey date applies.

Migrations 0042–0043. Tests: 31 database tests for passkey enforcement, plus routing, banner and header tests.

## 1.2.5 — Security fixes (10 Dec 2026)
- **Sign-in destinations are always on CareRoster.**
  - The `next` destination after sign-in, sign-up and email links is now parsed as a URL and kept only if it stays on this site.
  - Control characters (tab, CR, LF), backslashes and encoded equivalents are refused; anything else falls back to the dashboard.
- **Rate-limit keys are always HMAC-SHA256.** Without `RATE_LIMIT_SECRET`, each server instance uses a random key and logs a warning, instead of falling back to a plain hash. Setting the secret (`docs/DEPLOYMENT.md`) keeps counts shared across instances.
- **Changing your password signs out your other devices.** The change is recorded as a security event.
- **Accepting an invitation always needs a verified email that matches the invitation**, on every path (link or invitation list).
- **Audit records can't be changed or deleted.** `audit_logs` and `security_events` now refuse UPDATE, DELETE and TRUNCATE for every database role, as platform audit events already did.
- **CI:**
  - least-privilege workflow permissions;
  - actions pinned to commit SHAs;
  - `npm audit` (fails on high or critical);
  - a CycloneDX SBOM kept for 90 days;
  - a gitleaks history scan and CodeQL analysis in a separate workflow;
  - Dependabot for npm and GitHub Actions.

Migration 0041. Tests: 17 database tests, 22 redirect unit tests, 4 rate-key tests, 3 password-change tests, 15 browser tests that send the attack strings to the running app.

## 1.2.4 — In-app document preview (6 Dec 2026)
**Preview is now the default way to open a document.** PDF, PNG and JPG files open inside CareRoster, on phone, tablet and desktop. Download is still there as a secondary action, wherever it was before and for the same people.
- **One viewer for the whole app** (`components/document-preview`). It's used on employee documents (current and previous versions), My documents and the Documents expiry list (every row with a file). Participant and house documents will use the same component and endpoint contract when those modules store files (`docs/DOCUMENT_PREVIEW.md`).
- **PDFs:**
  - zoom (50–300%, fit to width; `+`, `-`, `0`) and page-by-page navigation;
  - selectable text that screen readers can read;
  - only pages near the screen are drawn, so a 300-page, 11.7 MB document opens in under a second.
- **Every state is handled:**
  - loading with real progress;
  - errors offer Try again where retrying can help, otherwise Download;
  - signed out, no access, empty file, password-protected, damaged, a file that isn't what its name says, and types that can't be previewed (Download only);
  - an expired secure link is renewed once without you noticing.
- **Security unchanged:**
  - files stay in the private bucket, and the server checks access as you (RLS) before handing out a 5-minute signed link;
  - the browser reads the file directly, without cookies or a referrer;
  - nothing is cached or made public.
- **Viewer choice:** Mozilla PDF.js 6.5, self-hosted, instead of Adobe PDF Embed API.
  - Adobe needs a Client ID per domain, runs Adobe's script in our pages and sends usage data to Adobe.
  - PDF.js runs on CareRoster's own domain with no outside calls, and the security policy stays as strict as before (WebAssembly off).
  - The comparison is in `docs/DOCUMENT_PREVIEW.md`.
- **Who opened it:** every preview and download is now recorded (downloads weren't before). People with View audit log see "Who opened it" under each document.

Migration 0040 (`document_access_events`, `log_document_access`, `document_access_history`, `private.can_view_document`). Tests:
- 5 database tests, including a check that the new access function agrees with the existing read policy for 56 user and document combinations;
- 8 loader tests;
- 2 browser tests;
- browser runs at three screen sizes covering large and multi-page PDFs, images, expired links, two tabs at once, no access and every error state.

## 1.2.3 — Bulk employee document import (Release D) (5 Dec 2026)
**Migration Centre → Import documents (ZIP)** brings certificates, checks and other employee documents across from another system in one archive.
- **The archive stays on your computer.** The browser reads its file list; only the list is sent first, and later only the files you approve are uploaded, one at a time, straight into each employee's private folder with your own session.
- **Safe reading** (the defensive ZIP reader from 1.2.2):
  - limits are checked before anything is read: 2 GB, 2,000 files and 6 folder levels;
  - a file compressed more than 100:1 is flagged as a possible zip bomb, and reading stops if a file comes out larger than the archive says;
  - every file's checksum is verified;
  - absolute paths and `..` are refused (paths are only ever labels), and password-protected, ZIP64 or unusually compressed files are refused rather than guessed at.
- **Matching:** each file is matched to an employee by folder or file name: the old system's employee ID, email or full name (either order). A category is matched by its name or the words in the path. A `manifest.csv` (File, Employee, Category, Issued, Expiry, Reference) is used instead when present.
  - Every suggestion says how it was found. Anything uncertain (a name found inside a file name, a category matched on some words, two employees with the same name) needs you to confirm or choose.
  - Review in pages with filters. Set the category or confirm suggestions for many files at once, set dates, or leave a file out.
- **Not imported, with the reason shown:** system files (`__MACOSX`, `.DS_Store`), other file types, empty files, files over 10 MB, unsafe paths and possible zip bombs. The same file twice for one employee, or a file already on their documents, is flagged as a duplicate and left out unless you include it.
- **Upload:**
  - Three files at a time, with real progress and a pause button.
  - Each file is checked to really be a PDF, PNG or JPG before upload (by its content, not its name), then again on the server after upload. A file that fails is removed and listed.
  - If the page is reloaded, it asks for the same archive and checks it's the same one.
- **Imported – verification required:** imported documents never count as approved. They show where they came from ("From another system: Jane Smith/First aid.pdf") and that they weren't scanned for malware. A reviewer **verifies** (approves) or rejects each one, with the usual expiry rules. On the Document expiry page they appear under "Awaiting review", not as missing and not as valid. No existing document is replaced.
- **Reconciliation and rollback:**
  - Documents carrying the import's ID must equal the files imported, and every file in the archive is accounted for.
  - Rollback removes unverified, unchanged imports and deletes their files. Anything verified, changed or replaced is kept and listed.
- **Who can do it:** Import data plus Upload for employees, both for the whole organisation.

**Security hardening:** Supabase's default table privileges had given the API roles TRUNCATE on every table and, for signed-out visitors, write privileges on later tables. RLS already blocked the writes, and the API never issues TRUNCATE, but those privileges are now removed from all tables and from the defaults for future tables.

**Malware scanning:** none is available to this deployment (see `docs/PLATFORM_PLAN.md`). Files are type-checked by content and size-limited, imported files are held as unverified, and the screen says they weren't scanned.

Migrations 0037 (enum values), 0038 (document import) and 0039 (table privileges). Tests: 12 database tests and an archive/manifest test.

## 1.2.2 — Migration Centre (Release C) (5 Dec 2026)
**Settings → Migration Centre** brings employees and participants across from another system. Nothing goes straight into live records.
- **Upload** a CSV or Excel (.xlsx) file, up to 10 MB and 5,000 rows. For a workbook you choose the sheet.
  - The file is read in the browser and only its cell values are sent. Older .xls files are refused with a clear message.
  - Excel dates come through as dates. Formulas are never run: the value Excel saved is used.
  - If a row has more cells than there are headings, extra columns are added ("Column J (no heading)"), so no value is dropped.
- **Column matching:** each field is matched to a column automatically, and the screen shows how and how confident each match is:
  - template, exact name, same name ignoring case and punctuation, a common name used by other systems (for example "Surname" for last name), similar words, or email-looking values;
  - anything under 90% must be ticked as checked before continuing, and the database refuses an unconfirmed mapping too;
  - columns left out are listed with sample values and have to be acknowledged. They're kept with the import for 30 days and never added to a record.
- **Templates:** save a mapping by column heading and reuse it for the next export from the same system.
- **Checking** happens in the database for every row:
  - Dates are read day first (03/02/2024 is 3 February), ISO, or "5 Mar 2023"; 03/15/2024 is an error, not a guess.
  - A leading zero dropped by a spreadsheet is restored on phone numbers and postcodes, and flagged.
  - "Victoria" becomes VIC; NDIS numbers lose their spaces; employment type, status and screening status accept the usual wording.
  - Each problem is listed by row and field, and the rows that won't be imported download as a CSV (with formulas neutralised) to fix and re-import.
- **Duplicates are flagged, never merged:**
  - Same ID or (participants) NDIS number as an existing record or an earlier row: can't be imported.
  - Same email, phone, or name (participants: name and date of birth): skipped unless a person ticks "Import as a new …". Name matching can be switched off.
  - IDs are checked again at the moment of import, in case someone added the person meanwhile.
- **Approve, import and reconcile:** after approval, rows are created in chunks with progress. Each record keeps the import's ID and the old system's ID, and the result is reconciled: records carrying the import's ID must equal rows imported, and every row in the file is accounted for.
- **Roll back** with a reason: removes only records from that import that nobody has changed or used since. Anything edited, linked to a login, or referenced anywhere else (shifts, documents, qualifications and so on, found from the database's foreign keys) is kept and listed.
- **Who can do it:** the new **Import data (Migration Centre)** permission, given to Administrators and the Organisation admin template, plus permission to manage employees or participants across the whole organisation. Staged rows are visible only to people with that permission.
- Imported employees and participants show "Imported from another system (ID …) on …" on their page.
- No AI is involved: matching runs in the browser on headings and is explained.

Also: toast messages' text colours now meet WCAG contrast (Sonner's defaults were just under 4.5:1).

Migrations 0035 (Migration Centre) and 0036 (the staging tables are select-only through the API; Supabase's default grants had given every privilege, with RLS already blocking writes). Tests: 12 database tests and 15 tests for the CSV, Excel, ZIP and mapping code.

## 1.2.1 — Platform support access and isolation tests (Release B) (5 Dec 2026)
**Support access (just in time)**
- A platform support admin or superadmin can look into **one organisation for a limited time** (15 minutes to 4 hours), with a written reason. Start it from the organisation's page in `/platform`.
- **Read-only by default.** Making changes needs a **second superadmin's approval**; nobody can approve their own request. Pending requests lapse after 24 hours.
- **Not impersonation**: support keeps their own identity and never signs in as anyone. A banner shows the organisation, the access level and the minutes left on every support page.
- **What support can see:** members and roles, locations, employees (no contact details), the next 14 days of roster (no participant names), document records (no files) and the organisation's activity log (what happened, not the changed values). **Never:** participant records, sensitive participant information, progress notes or any file.
- **What support can change** (with approval): a member's role, for example when the only administrator has left. It goes through the organisation's normal role rules and audit log.
- **Every section opened and every change** is written to the platform audit log.
- **The organisation is in control:**
  - Its administrators are notified when a session starts or is approved, and when support changes a role.
  - **Settings → Platform support access** shows every session: who, why, when and exactly what they opened.
  - Anyone who manages users can end a session immediately.
- Sessions expire on their own. The admin who opened a session, or any superadmin, can also end it at any time.

**Three-organisation isolation tests**
- ABC, Sunshine and Helping Hands each get the same records: staff, participants, shifts, documents, files and more.
- For every one of the 48 tables with an `organisation_id` column (found from the schema, so new tables are covered automatically):
  - Each organisation's administrator and support worker reads **zero** rows of the other two.
  - No administrator can update or delete their rows, even by ID.
- Also covered:
  - Files in another organisation's folder can't be listed, read or removed.
  - Nine functions given another organisation's IDs return nothing and change nothing.
  - Records can't be moved into another organisation.

Migrations 0033 (notification type) and 0034 (support access). Tests:
- 13 support-access database tests;
- 7 isolation-matrix tests;
- 2 more signed-out route checks.

## 1.2.0 — Platform foundation (Release A) (5 Dec 2026)
Assessment and plan for the platform expansion: `docs/PLATFORM_PLAN.md`.

**Security fix (found during the assessment)**
- **The gap:** someone with the "Users and access" permission could use the database API directly to move another member's membership, including an Administrator's, onto a different account, which then gained that access. The role rules only checked role and status changes.
- **Now:**
  - A membership's person and organisation can never be changed. This is enforced in the database for every caller.
  - Signed-in users can only update a membership's status and role.
  - The production audit log shows it was never used.

**Platform administration** (`/platform`)
- **Platform roles**: Superadmin, Support admin and Read-only admin.
  - They're kept apart from organisation roles, can't be obtained through sign-up, invitations or any organisation role, and can't be read or changed through the API.
  - The first superadmin is created once by the operator. After that, only a superadmin can grant or remove a role, always with a reason, and the last superadmin can't be removed.
- **Authenticator app required**: every platform page and database function needs a session verified with a 6-digit code (TOTP MFA). The first visit walks through setting up the app.
- **Overview**:
  - Organisations (and how many are suspended), employees, participants, locations and houses, accounts, people signed in within 30 days, and storage by bucket.
  - Recent platform events.
  - Counts only: no employee or participant details.
  - Subscriptions and revenue appear once billing exists; nothing is shown before there's real data.
- **Organisations**: search by name or ABN, filter by status. Each organisation's page has its profile, statistics (members, administrators, employees, participants, locations, recent shifts, documents, roles, document storage) and platform history.
- **Suspend and reactivate** (superadmin, reason required):
  - Suspending pauses every member's access straight away; nothing is deleted.
  - Members see an "Access paused" page instead of the "create an organisation" screen.
  - Reactivating restores exactly the people who had access, so anyone the organisation had suspended itself stays suspended.
  - It's recorded in the platform audit log and in the organisation's own audit log. Invitations can't be accepted while suspended.
- **Platform audit log**: who, which role, which organisation, what, why and the outcome. It can't be edited, deleted or truncated by anyone, including code running with full database rights.
- "Platform administration" appears in the account menu for platform admins only. Everyone else gets "Page not found" at `/platform`.

**Organisation roles**
- The built-in Administrator role is the **organisation superadmin** (labelled in Settings → Roles).
- New role **templates**: Organisation admin, Operations manager and House manager. Find them under "Start from" when creating a role. They only include permissions the creator holds, and none includes role management.
- A Payroll admin template arrives with the payroll features.

Migrations 0031 (membership status) and 0032 (platform foundation). Tests:
- 19 database tests: the escalation, MFA enforcement, role rules, bootstrap, suspension and reactivation, aggregate-only views, the append-only log;
- 5 unit tests for the templates;
- 6 more signed-out route checks.

The test database's `auth.uid()` now matches Supabase's exactly.

## 1.1.9 — Quality, security and upload speed (5 Dec 2026)
Audit and baseline: `docs/AUDIT-2026-12.md`. 27-point security review: `SECURITY-PROMPT.md`.

**Security**
- **Security headers on every page.** Before this release only HTTPS enforcement was sent, so the app could be framed (clickjacking). Now:
  - a Content-Security-Policy with no framing, no plugins, no `<base>` hijacking and form posts only to this site; connections only to this site and our Supabase project;
  - `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`;
  - `X-Powered-By` removed.
- **Session cookies are `Secure` in production.** The security doc wrongly said they were HTTP-only. They can't be, because the browser needs them for live notifications and uploads; this is now documented as a known, mitigated risk.
- **Rate limiting for sign-in, sign-up and password reset** (migration 0030). Supabase only saw our server's address, so its per-IP limits couldn't tell visitors apart. Counters use hashed keys only. Tripped limits are recorded in a private security log.
- Server-side validation added to the one action that took an unchecked ID.

**Document uploads** (the reported slowness)
- **Real progress.** The file now goes to storage with live byte counts (for example "2.5 MB of 3.0 MB · 84%"), instead of a button that looked frozen for the whole transfer.
- **Clear stages:** Check → Upload → Save → Done, with the failed step marked and a screen-reader announcement at each stage. The result says whether the document was submitted for review or saved as a draft: uploading never means approved.
- **Faster save.**
  - Before: 7 sequential network round trips, all before any confirmation.
  - Now: 4. The content check runs alongside the record creation, and a redundant database read was removed.
- **Renamed files are caught before uploading.** A text file renamed to `.pdf` is refused straight away, rather than after the upload. The server still checks every file.
- **Safe retry.** If the connection drops after the file arrives, "Retry saving" finishes the save without sending the file again, and a repeated save can't create a second record. Cancel works during the transfer. A file left behind by an abandoned form is removed.
- **Timing logs.** Each upload logs its transfer time and the time of each server step (no names or IDs), so real production timings can be read in Vercel.

**Speed**
- The Supabase browser library no longer loads with every page. JavaScript needed before a page is ready dropped about a quarter (dashboard 265 → 198 KB compressed; houses 261 → 194 KB, measured against a v1.1.8 build).

**Dashboards and screens**
- **Manager dashboard: "Needs attention" first.** It lists only what needs action, most urgent first: shifts today without workers, attendance exceptions, expired or missing documents, then shifts short in the next 14 days, documents awaiting review or expiring soon, notes awaiting review and scheduling conflicts. A quiet day says so. Static counts move to a smaller overview row, with no orphaned card.
- **Worker dashboard** leads with offers to answer and notes to write; the counts move below the shifts.
- **Document expiry** tiles are compact and colour-coded, most urgent first; "Valid" no longer looks the same as "Expired".

**Accessibility** (axe-core, WCAG 2.2 AA: zero violations on the 15 pages checked, at desktop and mobile)
- Fixed contrast: the sidebar version text, red error text on its light background, and white text on the lighter roster status colours.
- Calendar navigation buttons have text labels.
- Inline links are underlined.
- Wide tables can be scrolled with the keyboard.
- No page scrolls sideways at tablet width (the house page did).
- Visible keyboard focus everywhere, and reduced-motion respected.

Migration 0030 (additive). Tests:
- database: 6 new (rate limits);
- unit: 9 new (headers, upload);
- browser: 4 new (headers and CSP), each run at desktop and mobile sizes.

## 1.1.8 — House roster (4 Dec 2026)
- Each house has a **Roster** page (Houses → house → Roster), with a week view on desktop and mobile. Unfilled shifts are marked, and every shift opens the normal shift page.
- **Recurring patterns**:
  - Set the worker (or leave it open), shift name, shift type, times (overnight supported), days, and every week, every second week or every day.
  - Set the first and last dates. An end date is always required, at most a year at a time, and patterns can be extended later.
  - **Preview** lists every date with the worker's conflicts and saves nothing. **Publish** creates the shifts.
- **Same shift engine**: published shifts are ordinary CareRoster shifts. Statuses, allocation, availability, leave and conflict checks, override rules, notifications, shift history, attendance, audit and coverage all apply as before.
  - Dates where the worker has a conflict are left open (unfilled) instead of double-booking, unless someone with override permission gives a reason.
- **Changes** (from the pattern list, or the links on any shift in a pattern):
  - **This shift only**: the normal shift edit, including replacing the worker or cancelling.
  - **This and future shifts**: from a shift or a date onwards. The pattern is split, so earlier shifts keep their original details.
  - **The whole pattern**: every upcoming shift.
  - You can change times, the worker, the shift name and workers needed.
  - Shifts that have started, finished or been cancelled are never changed, and the result says how many were left alone.
  - Moving times re-checks every allocated worker with the existing conflict rules, and the change is refused (all or nothing) unless overridden.
  - **End early** cancels upcoming shifts after a date, with a reason, and keeps them on record.
- **Relief and temporary cover**: allocate anyone to an open shift with the existing allocation tools.
- Workers get **one summary notification** per publish or change, instead of one per shift.
- Permissions are the existing roster ones, limited by location: roster management to create and change shifts, allocation to assign workers, and override to accept conflicts.
- The conflict checks used for real shifts and for previews are now one shared database function, so previews match what allocation will say.
- Migration 0029; 15 new database tests (including a full year of daily shifts published in under a second) and 3 new unit tests

## 1.1.7 — House teams and staffing (4 Dec 2026)
- **Houses** (new menu item) lists every location, houses first. Each house page shows:
  - Team
  - Staffing requirements
  - Today's shifts with who is on them and whether they've clocked in
  - Coverage for the next 14 days
  - Unfilled shifts
- **House teams**: add employees as permanent, regular, relief or temporary, as a team member, team leader or house manager, with start and end dates.
  - An employee can be on any number of house teams.
  - Ending an assignment keeps it as history, and the employee's page lists their houses past and present.
  - Overlapping assignments to the same house are refused, and temporary assignments need an end date.
  - Adding someone to a team also places them at that location, so location-based access and rostering include them.
- **Staffing requirements** per house: name, days, times (overnight supported), workers needed, and optional start and end dates. Nothing is assumed. Each provider sets their own, and there are no built-in ratios.
- **Coverage** compares each requirement window with real shifts and allocations, using the house's local time, so daylight saving is handled.
  - Confirmed is the fewest workers on duty at any moment of the window, so a half-covered window shows as short.
  - Offers waiting, relief cover and unfilled shifts are shown alongside.
  - Nothing here creates shifts. House rosters come next, in the same shift engine.
- New permission **Manage house teams and staffing**, limited by location. Administrators and rostering coordinators have it. Viewing a house needs roster, employee or house access for that location.
- Migration 0028; 9 new database tests and 3 new unit tests

## 1.1.6 — Document expiry, reminders and rostering checks (4 Dec 2026)
- **Document expiry** page (new menu item for anyone who can view documents). It shows counts of valid, expiring, expired, awaiting-review and missing documents, worked out from the data each time.
  - Filter by status, expiry period (expired, or within 30/60/90 days), document type, location or house, and employee.
  - Results are sorted with the most urgent first, and each row links to the employee's documents.
- **Reminders** run once a day in the database at 7:15am AEDT (pg_cron). When an approved document enters its category's "expires soon" window, the employee and the reviewers who look after them get a notification. They get another when it expires. Each is sent once, and not at all if a newer approved document already exists.
- **Rostering**:
  - An approved, in-date document in a category linked to a credential type (for example First aid) now satisfies a support type's credential requirement, just like a certification record.
  - Categories can be set to **Needed to be rostered**. A worker without a valid approved document on the day of the shift then shows a "missing" or "expired" conflict. This uses the existing conflict and override rules.
  - Off for every category until an administrator turns it on.
- Only employees and categories the viewer may see are included. Location-limited staff see their locations only, and restricted categories need the restricted permission.
- Migrations 0026–0027; 7 new database tests and 3 new unit tests

## 1.1.5 — Employee documents (4 Dec 2026)
- Every employee has a **Documents & credentials** page (Employees → employee → Documents). Workers have their own under **My profile → Documents & credentials**
- Upload PDF, PNG or JPG files up to 10 MB. Files go to private storage: there are no public links, and downloads use a signed link that expires after a minute, given only to people who can see the document
- The server checks each file's contents, so a renamed file pretending to be a PDF or image is refused. Malware scanning isn't available on the current storage provider and isn't claimed
- Employees and managers upload into the same system. Who uploaded each file is recorded
- **Document categories** (Settings → Document categories). Twelve starting categories, all editable. Each category sets:
  - whether expiry is required, optional or not used
  - whether uploads need review
  - whether employees can upload and can see their documents
  - whether it is restricted (police checks, by default)
  - whether every employee must have one
  - how many days before expiry it counts as "expires soon"
- **Review**: Draft, Submitted, Under review, Approved and Rejected. A rejection needs a reason, which the employee sees. Reviewers can ask for a new version of an approved document. Nobody except an administrator can review their own documents
- **Versions**: uploading a new version never overwrites anything. The old version stays valid until the new one is approved, then it is marked Superseded and kept with its file. Every document has a history of who did what
- Missing required documents and expired or soon-to-expire ones are shown on each employee's page. "Expired" is worked out from the expiry date each time, so it can't go stale
- A document can be linked as evidence for an existing qualification or certification record; those records are unchanged
- New permissions: view documents, view restricted documents, upload for employees, review documents, manage document categories. Administrators get all five. Rostering coordinators get view, upload and review. Location-limited staff only see documents of employees at their locations
- Notifications when a document is submitted, approved, rejected, needs replacing, or is added to someone's profile
- Migrations 0024–0025; 18 new database tests and 5 new unit tests

## 1.1.4 — Location access: limit staff to their houses (4 Dec 2026)
- Settings → Users has a Locations column. A manager can be given access to all locations (the default, so nothing changes for existing staff) or only to chosen houses, branches or programs
- Invitations can be limited to locations too. Someone who is already location-limited can only invite people, or change people's access, within their own locations
- A location-limited person sees and manages only the shifts, participants, employees, availability, leave, attendance, checklist results and progress notes connected to their locations. Organisation settings, users and roles are unchanged by location access
- Their shift form only offers their locations and a location is required. Creating new participants stays with organisation-wide staff, because a new participant has no location yet
- Enforced by the database, not the menus: 70 access rules and 18 database functions now take location into account for 15 permissions. Changing a URL or record id does not reveal another location's records
- Organisation isolation is unchanged: every rule still starts from the organisation
- Migration 0023; 10 new database tests and 10 new unit tests; a performance check for a location-limited manager (one week's roster: 23 ms)

## 1.1.3 — Invited staff appear in Employees (4 Dec 2026)
- A login (membership) and an employee record are separate, and only employee records can be rostered. Invitations sent from Settings → Users created the login only, so a support worker who joined that way could sign in but was missing from Employees
- Anyone who joins with a worker-app role now gets an employee record automatically; an existing record with the same email is linked rather than duplicated
- Settings → Users shows each member's employee record, with "Add to Employees" for people without one (needs the Manage employees permission)
- Existing worker-app members without a record were added (backfill)
- Migration 0022; 7 new database tests (174 unit and database tests)

## 1.1.2 — Fix: page reloading endlessly between Dashboard and Sign in (4 Dec 2026)
- Cause: after a session was ended elsewhere (for example signing out on another device, which signs out everywhere), the browser still held a token that looked valid. The proxy treated that as signed in and sent /login to /dashboard; the dashboard asked the Auth server, was told the session no longer exists, and sent the person to /login: about 3,000 requests in under an hour in production
- The proxy now only sends signed-out visitors to sign in. Skipping the sign-in page for someone already signed in is decided by the sign-in and sign-up pages after checking with the Auth server, so an ended session simply shows the sign-in form
- Removed the "Date.now() while prerendering" errors logged on every page: the server marks the request-time boundary before the Supabase client reads the clock
- Reproduced both problems locally against a stand-in Supabase server before fixing; 4 new unit tests pin the proxy rule (167 unit and database tests, 58 browser tests)

## 1.1.1 — Fix: invited staff were sent to "create your organisation" (4 Dec 2026)
- Root cause: the app only knew about an invitation through the `next` address in the URL. When that was lost (the Supabase confirmation link fell back to the Site URL, still set to `localhost:3000`; the link was opened on another device; or the person later signed in from the normal sign-in page), a signed-in person with no organisation was sent to organisation set-up
- The server now looks up open invitations for the signed-in person's verified email. Anyone without an organisation who has an invitation goes to a new "You've been invited" page and joins with one click; organisation set-up is only for people with no invitation (or who choose "set up a new organisation instead")
- People already in one organisation see a notice on their dashboard and can join another without affecting the first
- Signing up from an invitation locks the invited email and explains the next step; an expired or misdirected email link keeps the destination; a sign-in code that lands on the home page is completed instead of dropped
- Acceptance runs under a row lock (no double acceptance), needs a verified email that matches the invitation, refuses expired, withdrawn or used invitations and deactivated roles, assigns exactly the invited role, and is recorded in the audit log
- Role history now lists changes made in the same instant in the right order (found by CI)
- Migrations 0020–0021; 10 new database tests and 4 new browser tests (163 unit and database tests, 58 browser tests)

## 1.1.0 — Custom roles and permissions (4 Dec 2026)
- Settings → Users & permissions → Roles: create, describe, duplicate, deactivate and reactivate roles; choose whether a role uses the manager workspace or the worker app
- Permission matrix grouped by module (rostering, participants, workforce, attendance, checklists, progress notes, organisation) with descriptions, sensitive markers, select all per module, a confirmation listing what will be added and removed, and a change history (who, when, what)
- Preview as role: the menu, experience and capabilities the role would have, updated as boxes are ticked; it never signs anyone in as the role
- 24 permissions, each enforced by the database: every access rule and database function that checked administrator / coordinator now checks a named permission (90 access rules, the 3 logo-storage rules and 22 functions rewritten from an audit of all of them)
- Every organisation gets three built-in roles that reproduce the previous access exactly; existing members and open invitations were moved onto them automatically. The Administrator role cannot be edited or deactivated
- No privilege escalation: people can only give out roles, invite to roles, or tick permissions they hold themselves; they cannot edit their own role or change the access of someone with more access; only an Administrator can grant the Administrator role
- Invitations and the Users page use roles; the invite page shows the role name; the dashboard, settings and menus show only what the role can use, so custom roles never see misleading zeros
- Migration 0019 (additive; the old role column stays in step for compatibility); 27 new database tests and 9 unit tests (153 total), mutation-checked

## 1.0.9 — Phase 2 Stage 4: structured progress notes (3 Dec 2026)
- One note per worker, participant and shift, written from the shift page; 14 standard sections (presentation, activities, personal care, meals, community, choices, goals, behaviours, antecedents, strategies, medication observations, staff communication, incidents, follow-up)
- Administrators choose which sections are shown and which are required — for every note or only for particular support types (Settings → Progress notes)
- Draft → submit → (return for clarification → resubmit) → approve; approval can be required or optional per organisation
- Submitted notes are never overwritten: changes are amendments with a reason, the previous text is kept and shown, and the other side is notified
- Only the author and administrators/coordinators can read a note; note text is not copied into the audit log
- Writing checks (rule-based, in the browser, not AI) flag missing required sections, vague phrases and judgemental words
- AI writing assistant: interface and safeguards only. No AI provider is connected, so it shows as unavailable; nothing is sent anywhere. Redaction of names, NDIS numbers, phone numbers, emails and addresses is built and tested for when one is approved
- Progress notes page (workers: notes to write, drafts, returned; coordinators: review queue); dashboards show notes to write / awaiting review; shift page lists its notes
- Migrations 0017–0018; 9 new database tests and 7 new unit tests (126 total)

## 1.0.8 — Phase 2 Stage 3: shift checklists (3 Dec 2026)
- Administrators create checklists for a support type, a participant, or both (Settings → Checklists)
- Tasks can require an explanation when not completed, and can be limited to workers holding a credential (e.g. medication)
- The checklist is copied onto the shift when work starts (a snapshot), so later template edits never change past shifts
- Workers answer each task: completed, not completed, not applicable, participant declined or unable to complete, with optional observations; open from clock-in until 12 hours after clock-out
- Only workers confirmed on the shift see its checklist; coordinators see the answers, who gave them and when
- Shift page warns when a support type requires a checklist and none was started
- Migration 0016; 8 new database tests

## 1.0.7 — Phase 2 Stage 2: shift attendance (3 Dec 2026)
- Clock in / clock out on the worker's phone, with server time, from 60 minutes before the start until the scheduled finish
- A reason is required when more than 10 minutes late or leaving more than 10 minutes early; both are recorded as exceptions
- Clock-out asks whether the shift was completed and what wasn't; coordinators are notified
- Duplicate clock-ins are impossible (one attendance per allocation) and a repeated request after a dropped connection returns the original record
- Worked time is calculated in the database
- Exceptions: late arrival, early departure, missed clock-in/out (detected automatically), no-show, participant or worker cancellation, interrupted shift, emergency termination; workers can report the ones they'd know about; coordinators record and resolve
- Coordinator corrections keep every original and new value, who changed it, when and why; the worker is notified and can see the history
- Shifts move to "In progress" at the first clock-in and "Completed" when every worker has clocked out or is recorded as a no-show/cancellation
- Optional location evidence (off by default; per-clock consent; one point, never tracked)
- Dashboards: who is on shift now and open attendance exceptions (managers); "you're clocked in" banner (workers)
- Migrations 0014–0015; 14 new database tests (102 total)

## 1.0.6 — Phase 2 Stage 1: foundations and mobile worker app (3 Dec 2026)
- Configurable support types (staffing, worker instructions, required credentials); missing or expired credentials flagged on allocation
- Service locations (branches, SIL homes, programs); shifts can be linked to one
- Shift contact person and an append-only shift history
- Participant alerts, goals, worker instructions, communication and support preferences (shown to confirmed workers only)
- Worker bottom tab bar on phones, profile page, richer dashboard and shift page
- Migration 0013

## 1.0.5 — Phase 1 Stage 5: testing and hardening (3 Dec 2026)
- CI on every push; public end-to-end tests on desktop and mobile with accessibility scans
- RLS performance fix (worker unfiltered read 1,775 ms → 12 ms on 50,000 shifts); migrations 0011–0012

## 1.0.4 — Phase 1 Stage 4: dashboards and notifications (3 Dec 2026)
- Administrator, coordinator and worker dashboards; notification centre with live badge; My shifts with accept/decline

## 1.0.3 — Phase 1 Stage 3: rostering (3 Dec 2026)
- Shifts, recurring series, conflict checks with administrator override, calendar with drag-and-drop, availability and leave

## 1.0.2 — Phase 1 Stage 2: people (3 Dec 2026)
- Organisation settings and logo, invitations, user management, participants, employees

## 1.0.1 — Phase 1 Stage 1: foundation (3 Dec 2026)
- Architecture, multi-tenant schema with RLS, authentication, onboarding, app shell, database security tests
