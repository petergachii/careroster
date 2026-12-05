-- =============================================================================
-- 1.2.3 — Narrow the API roles' table privileges
--
-- Supabase's default privileges gave tables created after the first
-- migrations every privilege for anon and authenticated, including
-- TRUNCATE (which RLS does not cover) and, for anon, INSERT/UPDATE/DELETE.
-- RLS already refused those writes and the API never issues TRUNCATE, so
-- nothing used them; this removes them so the database grants say the same
-- as the policies. Signed-in users keep SELECT/INSERT/UPDATE/DELETE where
-- they had them (RLS still decides each row); signed-out visitors keep only
-- SELECT (RLS gives them nothing). Tables created later get the same.
-- =============================================================================
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') loop
    execute format('revoke truncate, references, trigger on table public.%I from anon, authenticated', t.relname);
    execute format('revoke insert, update, delete on table public.%I from anon', t.relname);
  end loop;
end $$;

alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke insert, update, delete on tables from anon;
