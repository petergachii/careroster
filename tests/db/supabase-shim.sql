-- Minimal stand-in for the parts of Supabase that the migrations depend on,
-- so migrations and RLS can be tested in-process with PGlite.
-- NOT used in production: Supabase provides the real auth schema and roles.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key,
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb,
  -- Supabase sets this when the address is verified. Test users are verified
  -- unless a test inserts null.
  email_confirmed_at timestamptz default now()
);

-- Mirrors Supabase's implementation: the user id comes from the JWT 'sub' claim.
create function auth.uid() returns uuid language sql stable as $$
  select nullif(
    coalesce(current_setting('request.jwt.claim.sub', true),
             (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')),
    '')::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
