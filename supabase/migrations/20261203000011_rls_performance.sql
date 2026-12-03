-- 0011 RLS performance on high-volume tables.
--
-- The original policies called a SECURITY DEFINER function once per row
-- (e.g. private.is_assigned_to_shift(id)). For a query that is not filtered
-- by organisation, Postgres evaluated that function for every tenant's rows.
-- These versions compute "which organisations do I manage" and "which shifts /
-- participants can I see as a worker" ONCE per statement (an InitPlan via
-- `in (select ...)`), then use hashed lookups and the existing indexes.
--
-- Access is unchanged: the same rules, expressed as set lookups. The security
-- tests (tests/db/security.test.ts) cover each rule.

-- Organisations where the caller is an active administrator or coordinator.
create or replace function private.managed_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.organisation_id from public.organisation_memberships m
  where m.user_id = (select auth.uid()) and m.status = 'active'
    and m.role in ('administrator', 'coordinator');
$$;

-- Employee records linked to the caller, in organisations where they are active.
create or replace function private.my_employee_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select e.id from public.employees e
  join public.organisation_memberships m
    on m.organisation_id = e.organisation_id and m.user_id = e.user_id and m.status = 'active'
  where e.user_id = (select auth.uid());
$$;

-- Shifts on which the caller holds a live allocation (same rule as private.is_assigned_to_shift).
create or replace function private.my_assigned_shift_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.shift_id from public.shift_assignments a
  where a.employee_id in (select private.my_employee_ids())
    and a.status in ('offered', 'assigned', 'accepted');
$$;

-- Participants a worker may see (same rule and window as private.worker_can_view_participant).
create or replace function private.worker_visible_participant_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct sp.participant_id
  from public.shift_assignments a
  join public.shifts s on s.id = a.shift_id
  join public.shift_participants sp on sp.shift_id = s.id
  where a.employee_id in (select private.my_employee_ids())
    and a.status in ('offered', 'assigned', 'accepted')
    and s.status <> 'cancelled'
    and s.ends_at   > now() - interval '30 days'
    and s.starts_at < now() + interval '60 days';
$$;

revoke all on function private.managed_org_ids() from public;
revoke all on function private.my_employee_ids() from public;
revoke all on function private.my_assigned_shift_ids() from public;
revoke all on function private.worker_visible_participant_ids() from public;
grant execute on function private.managed_org_ids() to authenticated;
grant execute on function private.my_employee_ids() to authenticated;
grant execute on function private.my_assigned_shift_ids() to authenticated;
grant execute on function private.worker_visible_participant_ids() to authenticated;

drop policy shift_select on public.shifts;
create policy shift_select on public.shifts for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or id in (select private.my_assigned_shift_ids()));

drop policy sp_select on public.shift_participants;
create policy sp_select on public.shift_participants for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or shift_id in (select private.my_assigned_shift_ids()));

drop policy sa_select on public.shift_assignments;
create policy sa_select on public.shift_assignments for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or employee_id in (select private.my_employee_ids()));

drop policy participant_select on public.participants;
create policy participant_select on public.participants for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or id in (select private.worker_visible_participant_ids()));
