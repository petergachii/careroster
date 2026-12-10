# CareRoster — Deployment

## 1. Supabase
1. Create a project in **ap-southeast-2 (Sydney)** so data stays in Australia.
2. Apply the migrations in order, using either:
   - the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`, or
   - the SQL editor: run each file in `supabase/migrations/` in filename order.
3. **Authentication → URL configuration**
   - Site URL: your production URL, e.g. `https://careroster.vercel.app`
   - Redirect URLs: `https://careroster.vercel.app/auth/confirm`, `http://localhost:3000/auth/confirm`,
     and your Vercel preview pattern `https://*-<team>.vercel.app/auth/confirm`
4. **Authentication → Sign in / Providers → Email**: keep "Confirm email" on.
5. **Authentication → Security / Password settings**: minimum length 10; enable leaked-password protection; consider MFA for administrators.
6. **Authentication → Emails → SMTP**: configure a real SMTP provider before launch (the built-in sender is rate-limited and for testing only).
7. Run **Advisors → Security** and **Performance**, then resolve any findings.

## 2. Vercel
1. Push the repository to GitHub and import it into Vercel (framework: Next.js).
2. Set environment variables for Production and Preview:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `NEXT_PUBLIC_SITE_URL` (production URL; leave unset for previews so the request host is used)
3. Deploy. Region: set the function region to `syd1` (Sydney) to sit next to the database.

## 3. Local development
```bash
cp .env.example .env.local   # fill in values
npm install
npm run dev                  # http://localhost:3000
npm test                     # unit + database security tests (no Supabase needed)
npm run typecheck && npm run lint
```

## 4. Current environment (set up 3 Dec 2026)

| Item | Value |
|---|---|
| Supabase project | `careroster`, ref `ajcddpnprpfzmdvmrbmz`, region ap-southeast-2 (Sydney) |
| Supabase URL | `https://ajcddpnprpfzmdvmrbmz.supabase.co` |
| Migrations applied | 0001–0030 (all; see `supabase_migrations.schema_migrations`) |
| Vercel project | `careroster` (`prj_RB6FtaMnRHzXJyBAdTQTl5Mx9pde`), team petergachii's projects |
| Vercel Git link | `petergachii/careroster`, production branch `main` (pushing to `main` deploys) |
| Vercel env vars | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (all environments) |
| Production URL | https://careroster-black.vercel.app |
| `NEXT_PUBLIC_SITE_URL` | `https://careroster-black.vercel.app` (production) |
| Function region | `syd1` |
| Deployment protection | Vercel Authentication on `*.vercel.app` URLs (team default); only your Vercel team can open them until you change it or add a custom domain |

Platform administration (1.2.0):
- The first platform superadmin is created once, in the Supabase SQL editor (as the database owner): `select private.bootstrap_platform_superadmin('person@example.com');`. The account must already exist. Further roles are granted from `/platform/admins`.
- Platform pages need TOTP MFA. It is part of Supabase Auth; if set-up fails, check Authentication → Multi-factor in the dashboard.

Configuration actions from the 1.1.9 review (see `SECURITY-PROMPT.md`):
- **Supabase → Authentication → Password security:** turn on leaked-password protection.
- **Supabase → Authentication → Email:** confirm the email OTP expiry is 3600 seconds or less.
- **Vercel → Environment variables: `RATE_LIMIT_SECRET` (required for production).** A random value of at least 32 characters, marked *Sensitive*, for Production (and Preview if previews take sign-ins). Generate it on your own computer, for example `openssl rand -base64 48`; never paste it into chat or commit it. Without it each server instance uses its own random key, so attempts are counted per instance (weaker). Counters restart when it's added.

Reading upload timings in production: Vercel → Logs, search `document_upload`. `transfer_ms` is the browser-to-storage time; `server_ms` and `steps` are the save.

Still to do by hand in the Supabase dashboard (no API access for these from here):
Site URL and redirect URLs (section 1, step 3), password rules and leaked-password
protection (step 5), and SMTP (step 6).

## 5. Releasing changes safely

`main` deploys to production automatically, and **Preview deployments use the same
production Supabase project**. So:

1. Work on a branch. Every push runs CI (typecheck, lint, unit + database tests,
   production build, public end-to-end tests on desktop and mobile) and Vercel builds a preview.
2. Migrations must be **additive and backward-compatible**: the code currently on
   `main` must keep working after the migration is applied (new tables/columns are
   nullable or defaulted; nothing is renamed or dropped in the same release).
3. Run `npm test` (and `npm run db:perf` if policies changed) locally.
4. Apply the new migrations to Supabase (MCP `apply_migration` or `supabase db push`),
   check Advisors, then merge the branch to `main`.
5. Verify the production deployment and the signed-out redirect (`/dashboard` → `/login`).

**Supabase URL settings (required for email links).** Authentication → URL
Configuration: Site URL `https://careroster-black.vercel.app`; Redirect URLs
`https://careroster-black.vercel.app/**` and `http://localhost:3000/**`. While the
Site URL is still `http://localhost:3000`, confirmation links send people to
localhost. Since 1.1.1 they still reach their invitation once they sign in, but
the link itself looks broken.

**1.1.0 note.** Migration 0019 was applied to production in two parts
(`roles_permissions_part1`, `roles_permissions_part2`). Part 2 performs the same
policy and function rewrite as the generated section of the file, but from the
live definitions. Before applying, a test proved the two-part apply produces
exactly the same rules and functions as the file; afterwards every access rule
and every new function in production was compared by hash with the tested
build and matched. The only differences are comments that were already absent
from five older production functions.

### Rollback
- **Application:** Vercel → Deployments → the previous production deployment →
  *Instant Rollback* (or `vercel rollback`). This is safe because migrations are additive.
- **Database:** never roll back by dropping objects that hold data. Write a new
  forward migration that restores the previous behaviour (e.g. re-create the
  previous policy definitions, which are in the earlier migration files).
  Supabase daily backups (Pro plan) / PITR are the last resort for data loss.

### Recommended: a staging Supabase project
A second (free-tier) Supabase project for previews would let migrations be tested
before production and enable the signed-in end-to-end journeys. Set the Preview
environment variables in Vercel to the staging project and keep Production on
`careroster`.
