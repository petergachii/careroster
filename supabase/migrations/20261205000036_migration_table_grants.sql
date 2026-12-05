-- =============================================================================
-- 1.2.2 — Staging tables are read-only through the API
--
-- Supabase's default privileges give new public tables every privilege for
-- anon and authenticated. RLS already refuses writes (only select policies
-- exist), but these tables hold personal information from imports, so the
-- grants themselves are narrowed: authenticated may only select (RLS then
-- limits it to people with data.import); anon gets nothing. All changes go
-- through the migration_* functions.
-- =============================================================================
revoke all on table public.migration_batches, public.migration_rows, public.migration_templates from anon;
revoke insert, update, delete, truncate, references, trigger
  on table public.migration_batches, public.migration_rows, public.migration_templates from authenticated;
grant select on table public.migration_batches, public.migration_rows, public.migration_templates to authenticated;
