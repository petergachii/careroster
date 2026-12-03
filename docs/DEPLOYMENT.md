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
