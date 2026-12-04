-- =============================================================================
-- 1.1.7 — House teams and staffing requirements
--
-- Builds on service locations (a house is a location; any kind can have a
-- team). Nothing here creates shifts: rosters stay in the existing shift
-- engine, and coverage is measured from real shifts and allocations.
--
--   house_assignments            who works at a house, as what, from when to
--                                when. Ending an assignment keeps the row, so
--                                history is preserved; an employee can be on
--                                any number of house teams.
--   house_staffing_requirements  per-house staffing windows (days, times,
--                                workers needed). Set by each provider; no
--                                ratios are built in.
--   house_coverage(...)          required vs confirmed staff per window over
--                                the coming days, from real shifts.
-- =============================================================================

create type public.house_assignment_type as enum ('permanent', 'regular', 'relief', 'temporary');
create type public.house_team_role as enum ('member', 'team_leader', 'house_manager');

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, label, description, sensitive, self_service, sort) values
  ('houses.manage', 'Houses', 'Manage house teams and staffing',
   'Assign employees to house teams, end assignments and set each house''s staffing requirements.', false, false, 15);

create or replace function private.is_scoped_permission(p_key text)
returns boolean language sql immutable set search_path = '' as $$
  select p_key = any (array[
    'shifts.view_all','shifts.manage','shifts.allocate','shifts.override_conflicts',
    'participants.view','participants.manage','participants.view_sensitive',
    'employees.view','availability.view_all','leave.approve',
    'attendance.view_all','attendance.manage','checklists.view_results',
    'notes.view_all','notes.review',
    'documents.view','documents.view_restricted','documents.upload','documents.review',
    'houses.manage']);
$$;

insert into public.role_permissions (organisation_id, role_id, permission_key)
select r.organisation_id, r.id, 'houses.manage' from public.roles r
where r.system_key in ('administrator', 'coordinator')
on conflict do nothing;

create or replace function private.seed_system_roles(p_org uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.roles (organisation_id, name, description, base_role, system_key)
  values
    (p_org, 'Administrator', 'Full access to everything in this organisation. Cannot be edited.', 'administrator', 'administrator'),
    (p_org, 'Rostering coordinator', 'Runs the roster and day-to-day operations.', 'coordinator', 'coordinator'),
    (p_org, 'Support worker', 'Works shifts through the worker app.', 'support_worker', 'support_worker')
  on conflict (organisation_id, system_key) do nothing;

  -- Administrator: everything except the worker-app switch (as before).
  select id into v_id from public.roles where organisation_id = p_org and system_key = 'administrator';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, key from public.permissions where key <> 'shifts.respond'
  on conflict do nothing;

  select id into v_id from public.roles where organisation_id = p_org and system_key = 'coordinator';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(array[
    'shifts.view_all','shifts.manage','shifts.allocate',
    'participants.view','participants.manage','participants.view_sensitive',
    'employees.view','availability.view_all','leave.approve',
    'attendance.view_all','attendance.manage','checklists.view_results',
    'notes.view_all','notes.review',
    'documents.view','documents.upload','documents.review',
    'houses.manage']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;

  select id into v_id from public.roles where organisation_id = p_org and system_key = 'support_worker';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(array['shifts.respond','availability.manage_own']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;
end $$;

-- Can the caller see this house (its team, staffing and coverage)?
create or replace function private.can_view_house(p_org uuid, p_location uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission_at(p_org, 'shifts.view_all', p_location)
      or private.has_permission_at(p_org, 'employees.view', p_location)
      or private.has_permission_at(p_org, 'houses.manage', p_location);
$$;

-- Set form for policies: houses the caller can view.
create or replace function private.viewable_house_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select l.id from public.service_locations l
  where l.organisation_id in (select private.orgs_with_permission_unscoped('shifts.view_all')
                              union select private.orgs_with_permission_unscoped('employees.view')
                              union select private.orgs_with_permission_unscoped('houses.manage'))
  union select private.scoped_location_ids('shifts.view_all')
  union select private.scoped_location_ids('employees.view')
  union select private.scoped_location_ids('houses.manage');
$$;

-- ---------------------------------------------------------------------------
-- House teams
-- ---------------------------------------------------------------------------
create table public.house_assignments (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  location_id      uuid not null,
  employee_id      uuid not null,
  assignment_type  public.house_assignment_type not null,
  team_role        public.house_team_role not null default 'member',
  starts_on        date not null,
  ends_on          date check (ends_on is null or ends_on >= starts_on),
  notes            text check (notes is null or char_length(notes) <= 500),
  end_reason       text check (end_reason is null or char_length(end_reason) <= 500),
  created_by       uuid references auth.users(id) on delete set null,
  ended_by         uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, location_id) references public.service_locations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);
create index house_assignments_location_idx on public.house_assignments (location_id, starts_on);
create index house_assignments_employee_idx on public.house_assignments (employee_id);
alter table public.house_assignments enable row level security;
create trigger set_updated_at before update on public.house_assignments for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.house_assignments for each row execute function private.audit_row();

-- House viewers see the team; employees see their own assignments.
create policy ha_select on public.house_assignments for select to authenticated
  using (location_id in (select private.viewable_house_ids())
         or employee_id in (select private.my_employee_ids()));
grant select on public.house_assignments to authenticated;

create or replace function public.save_house_assignment(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  cur public.house_assignments;
  v_loc uuid;
  v_emp uuid;
  v_org uuid;
  v_start date := nullif(p ->> 'starts_on', '')::date;
  v_end date := nullif(p ->> 'ends_on', '')::date;
  v_type public.house_assignment_type := nullif(p ->> 'assignment_type', '')::public.house_assignment_type;
  v_role public.house_team_role := coalesce(nullif(p ->> 'team_role', ''), 'member')::public.house_team_role;
begin
  if v_id is not null then
    select * into cur from public.house_assignments where id = v_id for update;
    if not found then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
    v_loc := cur.location_id; v_emp := cur.employee_id; v_org := cur.organisation_id;
  else
    select l.id, l.organisation_id into v_loc, v_org from public.service_locations l where l.id = nullif(p ->> 'location_id', '')::uuid;
    if v_loc is null then raise exception 'House not found' using errcode = 'P0002'; end if;
    select e.id into v_emp from public.employees e
     where e.id = nullif(p ->> 'employee_id', '')::uuid and e.organisation_id = v_org and e.status <> 'inactive';
  end if;
  if not private.has_permission_at(v_org, 'houses.manage', v_loc) then
    raise exception 'House not found' using errcode = 'P0002';
  end if;
  if v_emp is null then raise exception 'Choose an active employee' using errcode = 'P0002'; end if;
  if v_type is null then raise exception 'Choose the type of assignment' using errcode = '22023'; end if;
  if v_start is null then raise exception 'Enter the start date' using errcode = '22023'; end if;
  if v_end is not null and v_end < v_start then
    raise exception 'The end date must be on or after the start date' using errcode = '22023';
  end if;
  if v_type = 'temporary' and v_end is null then
    raise exception 'A temporary assignment needs an end date' using errcode = '22023';
  end if;
  if exists (select 1 from public.house_assignments a
             where a.location_id = v_loc and a.employee_id = v_emp and a.id is distinct from v_id
               and daterange(a.starts_on, a.ends_on, '[]') && daterange(v_start, v_end, '[]')) then
    raise exception 'This employee is already on the team for some of those dates. End or change that assignment first' using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.house_assignments (organisation_id, location_id, employee_id, assignment_type, team_role,
      starts_on, ends_on, notes, created_by)
    values (v_org, v_loc, v_emp, v_type, v_role, v_start, v_end, nullif(btrim(coalesce(p ->> 'notes', '')), ''), (select auth.uid()))
    returning id into v_id;
    -- Working at a house puts the employee at that location, so location-based
    -- access (1.1.4) and rostering suggestions include them.
    insert into public.employee_locations (organisation_id, employee_id, location_id)
    values (v_org, v_emp, v_loc) on conflict do nothing;
  else
    update public.house_assignments
       set assignment_type = v_type, team_role = v_role, starts_on = v_start, ends_on = v_end,
           notes = nullif(btrim(coalesce(p ->> 'notes', '')), '')
     where id = v_id;
  end if;
  return v_id;
end $$;

-- End an assignment on a date. The record stays as history.
create or replace function public.end_house_assignment(p_assignment uuid, p_ends_on date, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.house_assignments;
begin
  select * into a from public.house_assignments where id = p_assignment for update;
  if not found or not private.has_permission_at(a.organisation_id, 'houses.manage', a.location_id) then
    raise exception 'Assignment not found' using errcode = 'P0002';
  end if;
  if p_ends_on is null or p_ends_on < a.starts_on then
    raise exception 'The end date must be on or after the start date' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Assignment ended'), true);
  update public.house_assignments
     set ends_on = p_ends_on, end_reason = nullif(btrim(p_reason), ''), ended_by = (select auth.uid())
   where id = a.id;
end $$;

-- ---------------------------------------------------------------------------
-- Staffing requirements
-- ---------------------------------------------------------------------------
create table public.house_staffing_requirements (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  location_id       uuid not null,
  label             text not null check (char_length(btrim(label)) between 1 and 60),
  -- Days of the week, 0 = Sunday. Overnight windows end on the next day.
  days              smallint[] not null check (cardinality(days) between 1 and 7 and days <@ array[0,1,2,3,4,5,6]::smallint[]),
  start_time        time not null,
  end_time          time not null check (end_time <> start_time),
  workers_required  smallint not null check (workers_required between 1 and 50),
  notes             text check (notes is null or char_length(notes) <= 500),
  effective_from    date,
  effective_to      date check (effective_to is null or effective_from is null or effective_to >= effective_from),
  active            boolean not null default true,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (organisation_id, location_id) references public.service_locations (organisation_id, id) on delete cascade
);
create index house_staffing_requirements_location_idx on public.house_staffing_requirements (location_id);
alter table public.house_staffing_requirements enable row level security;
create trigger set_updated_at before update on public.house_staffing_requirements for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.house_staffing_requirements for each row execute function private.audit_row();
create policy hsr_select on public.house_staffing_requirements for select to authenticated
  using (location_id in (select private.viewable_house_ids()));
grant select on public.house_staffing_requirements to authenticated;

create or replace function public.save_staffing_requirement(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_loc uuid;
  v_org uuid;
  v_days smallint[];
begin
  if v_id is not null then
    select location_id, organisation_id into v_loc, v_org from public.house_staffing_requirements where id = v_id;
  else
    select id, organisation_id into v_loc, v_org from public.service_locations where id = nullif(p ->> 'location_id', '')::uuid;
  end if;
  if v_loc is null or not private.has_permission_at(v_org, 'houses.manage', v_loc) then
    raise exception 'House not found' using errcode = 'P0002';
  end if;
  select array_agg(distinct x::smallint order by x::smallint) into v_days
    from jsonb_array_elements_text(coalesce(p -> 'days', '[]'::jsonb)) x;
  if v_days is null then raise exception 'Choose at least one day' using errcode = '22023'; end if;
  if nullif(p ->> 'start_time', '') is null or nullif(p ->> 'end_time', '') is null then
    raise exception 'Enter the start and finish times' using errcode = '22023';
  end if;
  if (p ->> 'start_time')::time = (p ->> 'end_time')::time then
    raise exception 'Start and finish times must differ' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.house_staffing_requirements (organisation_id, location_id, label, days, start_time, end_time,
      workers_required, notes, effective_from, effective_to, created_by)
    values (v_org, v_loc, btrim(coalesce(p ->> 'label', '')), v_days, (p ->> 'start_time')::time, (p ->> 'end_time')::time,
      coalesce((p ->> 'workers_required')::smallint, 1), nullif(btrim(coalesce(p ->> 'notes', '')), ''),
      nullif(p ->> 'effective_from', '')::date, nullif(p ->> 'effective_to', '')::date, (select auth.uid()))
    returning id into v_id;
  else
    update public.house_staffing_requirements set
      label = btrim(coalesce(p ->> 'label', '')), days = v_days,
      start_time = (p ->> 'start_time')::time, end_time = (p ->> 'end_time')::time,
      workers_required = coalesce((p ->> 'workers_required')::smallint, workers_required),
      notes = nullif(btrim(coalesce(p ->> 'notes', '')), ''),
      effective_from = nullif(p ->> 'effective_from', '')::date, effective_to = nullif(p ->> 'effective_to', '')::date,
      active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id;
  end if;
  return v_id;
end $$;

-- Requirements describe the future, not work done, so they can be removed.
create or replace function public.delete_staffing_requirement(p_requirement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.house_staffing_requirements;
begin
  select * into r from public.house_staffing_requirements where id = p_requirement;
  if not found or not private.has_permission_at(r.organisation_id, 'houses.manage', r.location_id) then
    raise exception 'Requirement not found' using errcode = 'P0002';
  end if;
  delete from public.house_staffing_requirements where id = r.id;
end $$;

-- ---------------------------------------------------------------------------
-- Coverage: each requirement window over the coming days, against real shifts
-- ---------------------------------------------------------------------------
-- confirmed = the lowest number of workers (assigned or accepted, on live
--             shifts at this house) on duty at any moment of the window
-- offered   = workers with an offer still waiting on a shift in the window
-- relief    = confirmed workers who are relief, temporary or not on the team
-- open_shifts = shifts in the window with fewer allocated workers than they need
-- Times are the house's local wall-clock times, so daylight saving is respected.
create or replace function public.house_coverage(p_location uuid, p_from date, p_days integer default 14)
returns table (slot_date date, requirement_id uuid, label text, starts_at timestamptz, ends_at timestamptz,
               required integer, confirmed integer, offered integer, relief integer, open_shifts integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_tz text;
  q record;
begin
  select l.organisation_id, o.timezone into v_org, v_tz
    from public.service_locations l join public.organisations o on o.id = l.organisation_id
   where l.id = p_location;
  if v_org is null or not private.can_view_house(v_org, p_location) then
    raise exception 'House not found' using errcode = 'P0002';
  end if;
  for q in
    select g::date as d, r.id as rid, r.label as rlabel, r.workers_required as req,
           (g::date + r.start_time) at time zone v_tz as s_at,
           (g::date + r.end_time + case when r.end_time <= r.start_time then interval '1 day' else interval '0' end) at time zone v_tz as e_at
    from generate_series(p_from, p_from + (least(greatest(coalesce(p_days, 14), 1), 42) - 1), interval '1 day') g
    join public.house_staffing_requirements r
      on r.location_id = p_location and r.active
     and extract(dow from g)::smallint = any (r.days)
     and (r.effective_from is null or r.effective_from <= g::date)
     and (r.effective_to is null or r.effective_to >= g::date)
    order by 1, 5
  loop
    slot_date := q.d; requirement_id := q.rid; label := q.rlabel; starts_at := q.s_at; ends_at := q.e_at; required := q.req;
    with live as (
      select sh.id, sh.starts_at, sh.ends_at, sh.required_workers, a.employee_id, a.status
      from public.shifts sh
      join public.shift_assignments a on a.shift_id = sh.id
      where sh.service_location_id = p_location and sh.status not in ('cancelled', 'draft')
        and sh.starts_at < q.e_at and sh.ends_at > q.s_at
        and a.status in ('offered', 'assigned', 'accepted')
    ),
    points as (
      select q.s_at as t
      union select l.starts_at from live l where l.starts_at > q.s_at and l.starts_at < q.e_at
      union select l.ends_at from live l where l.ends_at > q.s_at and l.ends_at < q.e_at
    )
    select coalesce(min((select count(distinct l.employee_id) from live l
                         where l.status in ('assigned', 'accepted') and l.starts_at <= p.t and l.ends_at > p.t)), 0)::int
      into confirmed from points p;
    select count(distinct a.employee_id)::int into offered
      from public.shifts sh join public.shift_assignments a on a.shift_id = sh.id
     where sh.service_location_id = p_location and sh.status not in ('cancelled', 'draft')
       and sh.starts_at < q.e_at and sh.ends_at > q.s_at and a.status = 'offered';
    select count(distinct a.employee_id)::int into relief
      from public.shifts sh join public.shift_assignments a on a.shift_id = sh.id
     where sh.service_location_id = p_location and sh.status not in ('cancelled', 'draft')
       and sh.starts_at < q.e_at and sh.ends_at > q.s_at and a.status in ('assigned', 'accepted')
       and not exists (select 1 from public.house_assignments ha
                       where ha.location_id = p_location and ha.employee_id = a.employee_id
                         and ha.assignment_type in ('permanent', 'regular')
                         and q.d between ha.starts_on and coalesce(ha.ends_on, 'infinity'::date));
    select count(*)::int into open_shifts
      from public.shifts sh
     where sh.service_location_id = p_location and sh.status not in ('cancelled', 'draft', 'completed')
       and sh.starts_at < q.e_at and sh.ends_at > q.s_at
       and (select count(*) from public.shift_assignments a
            where a.shift_id = sh.id and a.status in ('assigned', 'accepted')) < sh.required_workers;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.save_house_assignment(jsonb) from public, anon;
revoke all on function public.end_house_assignment(uuid, date, text) from public, anon;
revoke all on function public.save_staffing_requirement(jsonb) from public, anon;
revoke all on function public.delete_staffing_requirement(uuid) from public, anon;
revoke all on function public.house_coverage(uuid, date, integer) from public, anon;
grant execute on function public.save_house_assignment(jsonb) to authenticated;
grant execute on function public.end_house_assignment(uuid, date, text) to authenticated;
grant execute on function public.save_staffing_requirement(jsonb) to authenticated;
grant execute on function public.delete_staffing_requirement(uuid) to authenticated;
grant execute on function public.house_coverage(uuid, date, integer) to authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
revoke all on function private.send_document_reminders() from authenticated;
