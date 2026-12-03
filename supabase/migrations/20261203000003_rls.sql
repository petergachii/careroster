-- CareRoster Phase 1 — 0003: tenant isolation via Row Level Security
--
-- Every table in `public` has RLS enabled. With RLS on and no matching
-- policy, Postgres returns zero rows / rejects the write — so the default
-- is DENY. Policies below grant the minimum each role needs.
--
-- Helper functions are SECURITY DEFINER (so they can read memberships
-- without recursive RLS), STABLE, and pin search_path to '' to prevent
-- search-path hijacking. auth.uid() is wrapped in (select ...) so Postgres
-- evaluates it once per statement rather than once per row.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.has_role(p_org uuid, p_roles public.org_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organisation_memberships m
    where m.organisation_id = p_org
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = any (p_roles)
  );
$$;

create or replace function private.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_org, array['administrator','coordinator','support_worker']::public.org_role[]);
$$;

create or replace function private.is_manager(p_org uuid)  -- administrator or coordinator
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_org, array['administrator','coordinator']::public.org_role[]);
$$;

create or replace function private.is_admin(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role(p_org, array['administrator']::public.org_role[]);
$$;

-- The employee record linked to the current user in an organisation.
create or replace function private.current_employee_id(p_org uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.id from public.employees e
  where e.organisation_id = p_org and e.user_id = (select auth.uid()) and e.status <> 'inactive'
    and private.is_member(p_org)
  limit 1;
$$;

-- True when the current user holds a live (not declined/cancelled) assignment on the shift.
create or replace function private.is_assigned_to_shift(p_shift uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.shift_assignments a
    join public.employees e on e.id = a.employee_id
    join public.organisation_memberships m
      on m.organisation_id = a.organisation_id and m.user_id = e.user_id and m.status = 'active'
    where a.shift_id = p_shift
      and e.user_id = (select auth.uid())
      and a.status in ('offered','assigned','accepted')
  );
$$;

-- A support worker may see a participant's basic profile and contacts if
-- they hold a live assignment on any of that participant's shifts in a
-- window of 30 days past to 60 days ahead.
create or replace function private.worker_can_view_participant(p_participant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.shift_participants sp
    join public.shifts s on s.id = sp.shift_id
    join public.shift_assignments a on a.shift_id = s.id
    join public.employees e on e.id = a.employee_id
    join public.organisation_memberships m
      on m.organisation_id = s.organisation_id and m.user_id = e.user_id and m.status = 'active'
    where sp.participant_id = p_participant
      and e.user_id = (select auth.uid())
      and a.status in ('offered','assigned','accepted')
      and s.status <> 'cancelled'
      and s.ends_at   > now() - interval '30 days'
      and s.starts_at < now() + interval '60 days'
  );
$$;

-- Sensitive information (risk, support requirements) is narrower: the
-- worker must have ACCEPTED or been ASSIGNED (not merely offered) a shift
-- with the participant, within 7 days past to 14 days ahead.
create or replace function private.worker_can_view_participant_sensitive(p_participant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.shift_participants sp
    join public.shifts s on s.id = sp.shift_id
    join public.shift_assignments a on a.shift_id = s.id
    join public.employees e on e.id = a.employee_id
    join public.organisation_memberships m
      on m.organisation_id = s.organisation_id and m.user_id = e.user_id and m.status = 'active'
    where sp.participant_id = p_participant
      and e.user_id = (select auth.uid())
      and a.status in ('assigned','accepted')
      and s.status <> 'cancelled'
      and s.ends_at   > now() - interval '7 days'
      and s.starts_at < now() + interval '14 days'
  );
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Privileges: anon gets nothing; authenticated gets table privileges that
-- RLS then narrows row by row.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_logs from authenticated;
revoke insert, delete on public.notifications from authenticated;
revoke insert, delete on public.user_profiles from authenticated;

-- Enable RLS on every table.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- organisations — created only through public.create_organisation()
-- ---------------------------------------------------------------------------
create policy org_select on public.organisations for select to authenticated
  using (private.is_member(id));
create policy org_update on public.organisations for update to authenticated
  using (private.is_admin(id)) with check (private.is_admin(id));

-- ---------------------------------------------------------------------------
-- user_profiles — own profile, plus profiles of people in a shared organisation
-- ---------------------------------------------------------------------------
create policy profile_select on public.user_profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.organisation_memberships theirs
      where theirs.user_id = user_profiles.id and private.is_member(theirs.organisation_id)
    )
  );
create policy profile_update on public.user_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- organisation_memberships
-- ---------------------------------------------------------------------------
create policy membership_select on public.organisation_memberships for select to authenticated
  using (user_id = (select auth.uid()) or private.is_member(organisation_id));
create policy membership_insert on public.organisation_memberships for insert to authenticated
  with check (private.is_admin(organisation_id));
create policy membership_update on public.organisation_memberships for update to authenticated
  using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy membership_delete on public.organisation_memberships for delete to authenticated
  using (private.is_admin(organisation_id));

-- ---------------------------------------------------------------------------
-- participants and their child tables
-- ---------------------------------------------------------------------------
create policy participant_select on public.participants for select to authenticated
  using (private.is_manager(organisation_id) or private.worker_can_view_participant(id));
create policy participant_insert on public.participants for insert to authenticated
  with check (private.is_manager(organisation_id));
create policy participant_update on public.participants for update to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
-- No delete policy: participants are archived (archived_at / status), never hard-deleted by users.

create policy psi_select on public.participant_sensitive_info for select to authenticated
  using (private.is_manager(organisation_id) or private.worker_can_view_participant_sensitive(participant_id));
create policy psi_write on public.participant_sensitive_info for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

create policy pc_select on public.participant_contacts for select to authenticated
  using (private.is_manager(organisation_id) or private.worker_can_view_participant(participant_id));
create policy pc_write on public.participant_contacts for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

create policy ppw_select on public.participant_preferred_workers for select to authenticated
  using (private.is_manager(organisation_id));
create policy ppw_write on public.participant_preferred_workers for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

-- ---------------------------------------------------------------------------
-- employees and their child tables
-- ---------------------------------------------------------------------------
create policy employee_select on public.employees for select to authenticated
  using (private.is_manager(organisation_id) or (user_id = (select auth.uid()) and private.is_member(organisation_id)));
create policy employee_insert on public.employees for insert to authenticated
  with check (private.is_admin(organisation_id));
create policy employee_update on public.employees for update to authenticated
  using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
-- No delete policy: employees are deactivated, not deleted.

create policy eq_select on public.employee_qualifications for select to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy eq_write on public.employee_qualifications for all to authenticated
  using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));

create policy ec_select on public.employee_certifications for select to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy ec_write on public.employee_certifications for all to authenticated
  using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));

-- Availability: managers read all; workers manage their own.
create policy ea_select on public.employee_availability for select to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy ea_write on public.employee_availability for all to authenticated
  using (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id))
  with check (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id));

create policy eu_select on public.employee_unavailability for select to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy eu_insert on public.employee_unavailability for insert to authenticated
  with check (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy eu_update on public.employee_unavailability for update to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id))
  with check (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy eu_delete on public.employee_unavailability for delete to authenticated
  using (private.is_manager(organisation_id) or (employee_id = private.current_employee_id(organisation_id) and status = 'pending'));
-- (A trigger in 0004 stops workers approving their own leave.)

-- ---------------------------------------------------------------------------
-- Rostering
-- ---------------------------------------------------------------------------
create policy sr_all on public.shift_recurrences for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

create policy shift_select on public.shifts for select to authenticated
  using (private.is_manager(organisation_id) or private.is_assigned_to_shift(id));
create policy shift_insert on public.shifts for insert to authenticated
  with check (private.is_manager(organisation_id));
create policy shift_update on public.shifts for update to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
-- Only drafts can be hard-deleted; published shifts are cancelled instead.
create policy shift_delete on public.shifts for delete to authenticated
  using (private.is_manager(organisation_id) and status = 'draft');

create policy sp_select on public.shift_participants for select to authenticated
  using (private.is_manager(organisation_id) or private.is_assigned_to_shift(shift_id));
create policy sp_write on public.shift_participants for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

create policy sin_all on public.shift_internal_notes for all to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));

-- Assignments are CREATED only through public.assign_worker() (which runs
-- conflict detection) and RESPONDED TO only through
-- public.respond_to_shift_offer(). Direct inserts are therefore not allowed.
create policy sa_select on public.shift_assignments for select to authenticated
  using (private.is_manager(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy sa_update on public.shift_assignments for update to authenticated
  using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
create policy sa_delete on public.shift_assignments for delete to authenticated
  using (private.is_manager(organisation_id));

-- ---------------------------------------------------------------------------
-- Notifications: recipients read theirs and may mark them read.
-- ---------------------------------------------------------------------------
create policy notif_select on public.notifications for select to authenticated
  using (recipient_user_id = (select auth.uid()) and private.is_member(organisation_id));
create policy notif_update on public.notifications for update to authenticated
  using (recipient_user_id = (select auth.uid())) with check (recipient_user_id = (select auth.uid()));
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- Audit logs: administrators read; nobody writes directly.
-- ---------------------------------------------------------------------------
create policy audit_select on public.audit_logs for select to authenticated
  using (private.is_admin(organisation_id));
