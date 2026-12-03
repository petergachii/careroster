-- CareRoster Phase 1 Stage 4 — 0010: dashboard queries and live notifications

-- Allocations in the next p_days whose conflicts (re-checked now) include
-- something that was not already overridden. Managers only.
create or replace function public.upcoming_conflicts(p_org uuid, p_days int default 14)
returns table (shift_id uuid, title text, starts_at timestamptz, employee_id uuid, employee_name text, conflicts jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare r record; v jsonb;
begin
  if not private.is_manager(p_org) then
    raise exception 'You do not have permission to view this' using errcode = '42501';
  end if;
  for r in
    select s.id as sid, s.title as stitle, s.starts_at as sstart, e.id as eid,
           e.first_name || ' ' || e.last_name as ename, coalesce(a.conflicts, '[]'::jsonb) as overridden
    from public.shift_assignments a
    join public.shifts s on s.id = a.shift_id
    join public.employees e on e.id = a.employee_id
    where s.organisation_id = p_org
      and s.status not in ('cancelled', 'completed', 'draft')
      and a.status in ('offered', 'assigned', 'accepted')
      and s.starts_at >= now() and s.starts_at < now() + make_interval(days => least(greatest(p_days, 1), 60))
    order by s.starts_at
  loop
    select coalesce(jsonb_agg(c), '[]'::jsonb) into v
    from jsonb_array_elements(public.get_shift_conflicts(r.sid, r.eid)) c
    where not exists (select 1 from jsonb_array_elements(r.overridden) o where o ->> 'code' = c ->> 'code');
    if jsonb_array_length(v) > 0 then
      shift_id := r.sid; title := r.stitle; starts_at := r.sstart; employee_id := r.eid; employee_name := r.ename; conflicts := v;
      return next;
    end if;
  end loop;
end $$;

revoke all on function public.upcoming_conflicts(uuid, int) from public, anon;
grant execute on function public.upcoming_conflicts(uuid, int) to authenticated;

-- Live notifications: publish inserts to Supabase Realtime. Realtime applies
-- the table's RLS, so each user only receives their own notifications.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;

-- Mark all of the current user's notifications in an organisation as read.
create or replace function public.mark_notifications_read(p_org uuid)
returns integer language sql security definer set search_path = '' as $$
  with u as (
    update public.notifications set read_at = now()
    where organisation_id = p_org and recipient_user_id = (select auth.uid()) and read_at is null
    returning 1
  )
  select count(*)::int from u;
$$;
revoke all on function public.mark_notifications_read(uuid) from public, anon;
grant execute on function public.mark_notifications_read(uuid) to authenticated;
