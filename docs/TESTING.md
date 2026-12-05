# CareRoster — Testing

| Layer | Command | Needs | Runs in CI |
|---|---|---|---|
| Unit (validation, permissions) | `npm test` | nothing | yes |
| Database security and business rules | `npm test` (or `npm run db:test`) | nothing — Postgres runs in-process via PGlite with every migration applied | yes |
| RLS performance at scale | `npm run db:perf` | nothing (seeds ~50,000 shifts; ~20 s) | no (run before changing policies) |
| Public end-to-end (desktop + mobile) | `npm run build && npm run e2e` | a Chromium; set `PW_CHROME_PATH` to use an installed Chrome | yes |
| Signed-in journeys | `npm run e2e:journeys` | a **staging** deployment and test accounts (see `e2e/journeys.spec.ts`) | no — skipped until staging exists |
| Accessibility lint | `npm run lint` | nothing (full `jsx-a11y` recommended rules) | yes |

## What the database tests cover
- **Tenant isolation:** signed-out users read nothing; one provider can't read or write another's records; composite foreign keys refuse cross-tenant links even for privileged code.
- **Roles:** coordinators can't create employees or read the audit log; workers can't allocate themselves, approve their own leave, edit assignments directly, or answer someone else's offer.
- **Worker visibility:** offered shifts reveal the basic profile only; sensitive info needs an accepted or assigned shift; declining an offer or a suspended membership removes access; the 30-day participant window; unfiltered reads return only the worker's own shifts.
- **Rostering:** local-time storage across daylight-saving changes, recurring series, conflict detection (overlap, availability, leave, screening), administrator-only overrides with audited reasons, reschedule re-validation, draft-only deletion.
- **Invitations:** single use, bound to the invited email, 7-day expiry, revocation, hashed tokens.
- **Dashboards and notifications:** upcoming conflicts (managers only), mark-read only touches the caller's rows.

Policies were mutation-checked: weakening a policy or helper (e.g. `using (true)`, or dropping the assignment-status filter) makes tests fail.

## RLS performance (3 Dec 2026, PGlite, 10 tenants × 5,000 shifts, 300 participants, 150 employees)

| Query | Role | Before 0011 | After 0011 |
|---|---|---|---|
| One week of roster | coordinator | 2 ms | 14 ms (97 rows) |
| Active participant count | coordinator | 8 ms | 1 ms |
| Unfilled shifts, 14 days | coordinator | 1 ms | 1 ms |
| My shifts, 14 days | worker | 5 ms | 8 ms |
| Visible participants | worker | 46 ms | 27 ms |
| Shifts with no filter | worker | **1,775 ms** | **12 ms** |

Before migration 0011, the worker's unfiltered read evaluated the access function once per row of every tenant's shifts. Policies now compute the caller's organisations and allocated shifts once per statement. PGlite is slower than a real Supabase instance; the point is that cost no longer grows with other tenants' data.

## Upload and security checks (1.1.9)
- `src/lib/upload.test.ts`: progress percentage only when measurable, storage error messages, and renamed-file detection.
- `src/lib/security-headers.test.ts`: the CSP directives and other headers.
- `tests/db/rate-limits.test.ts`: limits, windows, input validation, security log, and no API access to the counters.
- `e2e/public.spec.ts`: headers on 3 routes, and no CSP violations on the sign-in page (desktop and mobile).
- Done by hand for this release with Playwright against a local production build and a Supabase stand-in. These need the stand-in, so they're not in CI:
  - axe-core on 15 signed-in pages at 1440, 820 and 390 px;
  - the throttled upload journey (750 KB/s: progress shown within 59 ms, 3 MB transferred in about 4.2 s);
  - the retry path.

## Not yet automated
- Signed-in journeys (dashboards, roster, allocation, accepting an offer) in a browser — written, waiting for a staging Supabase project.
- Realtime notification delivery (Supabase Realtime can't run in PGlite).
- Email delivery (needs SMTP).
