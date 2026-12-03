-- 0013 Phase 2 foundations
--   * private.can_manage: the single management-access check used by every new
--     Phase 2 policy (today = administrator or coordinator; location scoping later)
--   * configurable support types (seeded from the old fixed categories)
--   * service locations (tables only; location-scoped permissions come later)
--   * shifts: support type, service location, contact person
--   * participant alerts, goals, worker instructions and preferences
--   * shift_events: readable, append-only shift timeline
-- Additive only: existing columns and behaviour are unchanged.

create or replace function private.can_manage(p_org uuid, p_location uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  -- p_location is accepted now so call sites don't change when location scoping arrives.
  select private.is_manager(p_org);
$$;

-- ---------------------------------------------------------------------------
-- Support types
-- ---------------------------------------------------------------------------
create table public.support_types (
  id                       uuid primary key default gen_random_uuid(),
  organisation_id          uuid not null references public.organisations(id) on delete cascade,
  name                     text not null check (char_length(name) between 2 and 100),
  category                 public.shift_category not null default 'other',
  description              text check (char_length(description) <= 2000),
  default_required_workers smallint not null default 1 check (default_required_workers between 1 and 20),
  worker_instructions      text check (char_length(worker_instructions) <= 4000),
  requires_checklist       boolean not null default false,
  billable                 boolean not null default true,
  travel_billable          boolean not null default false,
  active                   boolean not null default true,
  sort_order               smallint not null default 0,
  created_by               uuid references auth.users(id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organisation_id, id)
);
create unique index support_types_name_key on public.support_types (organisation_id, lower(name));
create index support_types_created_by_idx on public.support_types (created_by) where created_by is not null;

-- Credentials a worker must hold (current, unexpired) to be allocated to this support type.
create table public.support_type_requirements (
  organisation_id  uuid not null,
  support_type_id  uuid not null,
  kind             public.certification_kind not null,
  mandatory        boolean not null default true,
  created_at       timestamptz not null default now(),
  primary key (support_type_id, kind),
  foreign key (organisation_id, support_type_id) references public.support_types (organisation_id, id) on delete cascade
);
create index support_type_requirements_org_idx on public.support_type_requirements (organisation_id, support_type_id);

create or replace function private.seed_support_types(p_org uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.support_types (organisation_id, name, category, sort_order, default_required_workers)
  select p_org, v.name, v.cat::public.shift_category, v.ord, 1
  from (values
    ('Community access', 'community_access', 1), ('Personal care', 'personal_care', 2),
    ('Domestic assistance', 'domestic_assistance', 3), ('Daily living support', 'daily_living_support', 4),
    ('Transport', 'transport', 5), ('Group activities', 'group_activities', 6),
    ('Overnight support', 'overnight_support', 7), ('Sleepover', 'sleepover', 8),
    ('Active overnight', 'active_overnight', 9), ('Other', 'other', 10)
  ) v(name, cat, ord)
  where not exists (select 1 from public.support_types s where s.organisation_id = p_org);
$$;

create or replace function private.on_organisation_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_support_types(new.id);
  return new;
end $$;
create trigger seed_defaults after insert on public.organisations
  for each row execute function private.on_organisation_created();

select private.seed_support_types(id) from public.organisations;

-- ---------------------------------------------------------------------------
-- Service locations (head office, branches, SIL homes, programs ...)
-- ---------------------------------------------------------------------------
create type public.location_kind as enum ('head_office', 'branch', 'sil_home', 'community', 'program', 'other');

create table public.service_locations (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  name             text not null check (char_length(name) between 2 and 120),
  kind             public.location_kind not null default 'branch',
  address_line1    text,
  suburb           text,
  state            text check (state in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA')),
  postcode         char(4) check (postcode ~ '^[0-9]{4}$'),
  phone            text,
  active           boolean not null default true,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id)
);
create unique index service_locations_name_key on public.service_locations (organisation_id, lower(name));
create index service_locations_created_by_idx on public.service_locations (created_by) where created_by is not null;

create table public.employee_locations (
  organisation_id  uuid not null,
  employee_id      uuid not null,
  location_id      uuid not null,
  created_at       timestamptz not null default now(),
  primary key (employee_id, location_id),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade,
  foreign key (organisation_id, location_id) references public.service_locations (organisation_id, id) on delete cascade
);
create index employee_locations_location_idx on public.employee_locations (organisation_id, location_id);

create table public.participant_locations (
  organisation_id  uuid not null,
  participant_id   uuid not null,
  location_id      uuid not null,
  created_at       timestamptz not null default now(),
  primary key (participant_id, location_id),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade,
  foreign key (organisation_id, location_id) references public.service_locations (organisation_id, id) on delete cascade
);
create index participant_locations_location_idx on public.participant_locations (organisation_id, location_id);

-- ---------------------------------------------------------------------------
-- Shifts: support type, service location, contact person
-- ---------------------------------------------------------------------------
alter table public.shifts
  add column support_type_id     uuid,
  add column service_location_id uuid,
  add column contact_user_id     uuid references auth.users(id) on delete set null,
  add constraint shifts_support_type_fkey foreign key (organisation_id, support_type_id)
      references public.support_types (organisation_id, id) on delete set null (support_type_id),
  add constraint shifts_service_location_fkey foreign key (organisation_id, service_location_id)
      references public.service_locations (organisation_id, id) on delete set null (service_location_id);
create index shifts_support_type_idx on public.shifts (organisation_id, support_type_id) where support_type_id is not null;
create index shifts_service_location_idx on public.shifts (organisation_id, service_location_id) where service_location_id is not null;
create index shifts_contact_user_idx on public.shifts (contact_user_id) where contact_user_id is not null;

-- Backfill: each existing shift gets the seeded support type for its category; contact = creator.
-- (Only these two columns change, so no notifications or reschedule checks fire; the audit log records the fix.)
update public.shifts s
   set support_type_id = st.id,
       contact_user_id = coalesce(s.contact_user_id, s.created_by)
  from public.support_types st
 where st.organisation_id = s.organisation_id and st.category = s.category and s.support_type_id is null
   and st.id = (select id from public.support_types x where x.organisation_id = s.organisation_id and x.category = s.category order by sort_order limit 1);

-- ---------------------------------------------------------------------------
-- Participant: alerts, goals, instructions and preferences
-- ---------------------------------------------------------------------------
alter table public.participant_sensitive_info
  add column worker_instructions       text check (char_length(worker_instructions) <= 4000),
  add column communication_preferences text check (char_length(communication_preferences) <= 2000),
  add column support_preferences       text check (char_length(support_preferences) <= 2000);

create type public.alert_severity as enum ('info', 'warning', 'critical');

create table public.participant_alerts (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  participant_id   uuid not null,
  severity         public.alert_severity not null default 'warning',
  title            text not null check (char_length(title) between 2 and 120),
  body             text check (char_length(body) <= 2000),
  active           boolean not null default true,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade
);
create index participant_alerts_participant_idx on public.participant_alerts (organisation_id, participant_id) where active;
create index participant_alerts_created_by_idx on public.participant_alerts (created_by) where created_by is not null;

create type public.goal_status as enum ('active', 'achieved', 'discontinued');

create table public.participant_goals (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  participant_id   uuid not null,
  goal             text not null check (char_length(goal) between 2 and 500),
  details          text check (char_length(details) <= 2000),
  status           public.goal_status not null default 'active',
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade
);
create index participant_goals_participant_idx on public.participant_goals (organisation_id, participant_id);
create index participant_goals_created_by_idx on public.participant_goals (created_by) where created_by is not null;

-- ---------------------------------------------------------------------------
-- Shift timeline (append-only; written only by database code)
-- ---------------------------------------------------------------------------
create table public.shift_events (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  shift_id         uuid not null,
  event            text not null check (event in (
                     'created', 'published', 'edited', 'rescheduled', 'cancelled',
                     'offered', 'assigned', 'accepted', 'declined', 'allocation_removed',
                     'clocked_in', 'clocked_out', 'started', 'completed',
                     'attendance_corrected', 'exception_recorded',
                     'note_submitted', 'note_returned', 'note_approved', 'handover_created',
                     'timesheet_approved')),
  actor_user_id    uuid references auth.users(id) on delete set null,
  employee_id      uuid,
  details          jsonb,
  occurred_at      timestamptz not null default now(),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade
);
create index shift_events_shift_idx on public.shift_events (shift_id, occurred_at);
create index shift_events_org_idx on public.shift_events (organisation_id, occurred_at desc);
create index shift_events_actor_idx on public.shift_events (actor_user_id) where actor_user_id is not null;

create or replace function private.log_shift_event(
  p_org uuid, p_shift uuid, p_event text, p_employee uuid default null, p_details jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.shift_events (organisation_id, shift_id, event, actor_user_id, employee_id, details)
  values (p_org, p_shift, p_event, (select auth.uid()), p_employee, p_details);
$$;

create or replace function private.shift_timeline_on_shift()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_shift_event(new.organisation_id, new.id, 'created');
    if new.status <> 'draft' then perform private.log_shift_event(new.organisation_id, new.id, 'published'); end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if old.status = 'draft' and new.status <> 'cancelled' then
      perform private.log_shift_event(new.organisation_id, new.id, 'published');
    elsif new.status = 'cancelled' then
      perform private.log_shift_event(new.organisation_id, new.id, 'cancelled', null, jsonb_build_object('reason', new.cancelled_reason));
    end if;
  end if;
  if (new.starts_at, new.ends_at) is distinct from (old.starts_at, old.ends_at) then
    perform private.log_shift_event(new.organisation_id, new.id, 'rescheduled', null,
      jsonb_build_object('from', jsonb_build_array(old.starts_at, old.ends_at), 'to', jsonb_build_array(new.starts_at, new.ends_at)));
  elsif (new.title, new.support_type_id, new.service_location_id, new.required_workers, new.location_name, new.address_line1, new.suburb, new.description)
        is distinct from
        (old.title, old.support_type_id, old.service_location_id, old.required_workers, old.location_name, old.address_line1, old.suburb, old.description) then
    perform private.log_shift_event(new.organisation_id, new.id, 'edited');
  end if;
  return new;
end $$;
create trigger timeline after insert or update on public.shifts
  for each row execute function private.shift_timeline_on_shift();

create or replace function private.shift_timeline_on_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  v_event := case new.status
    when 'offered' then 'offered' when 'assigned' then 'assigned' when 'accepted' then 'accepted'
    when 'declined' then 'declined' when 'cancelled' then 'allocation_removed' end;
  perform private.log_shift_event(new.organisation_id, new.shift_id, v_event, new.employee_id,
    case when new.status = 'declined' and new.decline_reason is not null then jsonb_build_object('reason', new.decline_reason)
         when new.override_reason is not null and tg_op = 'INSERT' then jsonb_build_object('override_reason', new.override_reason) end);
  return new;
end $$;
create trigger timeline after insert or update of status on public.shift_assignments
  for each row execute function private.shift_timeline_on_assignment();

-- ---------------------------------------------------------------------------
-- updated_at + audit triggers
-- ---------------------------------------------------------------------------
create trigger set_updated_at before update on public.support_types     for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.service_locations for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.participant_alerts for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.participant_goals for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.support_types       for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.service_locations   for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.participant_alerts  for each row execute function private.audit_row('redact');
create trigger audit after insert or update or delete on public.participant_goals   for each row execute function private.audit_row('redact');

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.support_types             enable row level security;
alter table public.support_type_requirements enable row level security;
alter table public.service_locations         enable row level security;
alter table public.employee_locations        enable row level security;
alter table public.participant_locations     enable row level security;
alter table public.participant_alerts        enable row level security;
alter table public.participant_goals         enable row level security;
alter table public.shift_events              enable row level security;

revoke all on public.support_types, public.support_type_requirements, public.service_locations, public.employee_locations,
  public.participant_locations, public.participant_alerts, public.participant_goals, public.shift_events from anon;
grant select, insert, update, delete on public.support_types, public.support_type_requirements, public.service_locations,
  public.employee_locations, public.participant_locations, public.participant_alerts, public.participant_goals to authenticated;
grant select on public.shift_events to authenticated;

-- Support types and locations: every member can read (names appear on shifts); administrators configure.
create policy st_select on public.support_types for select to authenticated using (private.is_member(organisation_id));
create policy st_insert on public.support_types for insert to authenticated with check (private.is_admin(organisation_id));
create policy st_update on public.support_types for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy str_select on public.support_type_requirements for select to authenticated using (private.is_member(organisation_id));
create policy str_insert on public.support_type_requirements for insert to authenticated with check (private.is_admin(organisation_id));
create policy str_update on public.support_type_requirements for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy str_delete on public.support_type_requirements for delete to authenticated using (private.is_admin(organisation_id));

create policy sl_select on public.service_locations for select to authenticated using (private.is_member(organisation_id));
create policy sl_insert on public.service_locations for insert to authenticated with check (private.is_admin(organisation_id));
create policy sl_update on public.service_locations for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));

create policy el_select on public.employee_locations for select to authenticated
  using (private.can_manage(organisation_id, location_id) or employee_id in (select private.my_employee_ids()));
create policy el_insert on public.employee_locations for insert to authenticated with check (private.is_admin(organisation_id));
create policy el_delete on public.employee_locations for delete to authenticated using (private.is_admin(organisation_id));
create policy pl_select on public.participant_locations for select to authenticated using (private.can_manage(organisation_id, location_id));
create policy pl_insert on public.participant_locations for insert to authenticated with check (private.can_manage(organisation_id, location_id));
create policy pl_delete on public.participant_locations for delete to authenticated using (private.can_manage(organisation_id, location_id));

-- Alerts and goals follow the SENSITIVE rule: managers, or workers assigned/accepted on a current shift.
create policy pa_select on public.participant_alerts for select to authenticated
  using (private.can_manage(organisation_id) or private.worker_can_view_participant_sensitive(participant_id));
create policy pa_insert on public.participant_alerts for insert to authenticated with check (private.can_manage(organisation_id));
create policy pa_update on public.participant_alerts for update to authenticated using (private.can_manage(organisation_id)) with check (private.can_manage(organisation_id));
create policy pg_select on public.participant_goals for select to authenticated
  using (private.can_manage(organisation_id) or private.worker_can_view_participant_sensitive(participant_id));
create policy pg_insert on public.participant_goals for insert to authenticated with check (private.can_manage(organisation_id));
create policy pg_update on public.participant_goals for update to authenticated using (private.can_manage(organisation_id)) with check (private.can_manage(organisation_id));

-- Timeline: managers, and workers allocated to the shift. No write policies (database code only).
create policy se_select on public.shift_events for select to authenticated
  using (organisation_id in (select private.managed_org_ids()) or shift_id in (select private.my_assigned_shift_ids()));

-- A worker may update their own phone and address; nothing else on the employee record.
create or replace function public.update_my_contact_details(p_org uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := private.current_employee_id(p_org);
begin
  if v_emp is null then raise exception 'Your login is not linked to an employee record' using errcode = 'P0002'; end if;
  update public.employees set
    phone = nullif(btrim(p ->> 'phone'), ''),
    address_line1 = nullif(btrim(p ->> 'address_line1'), ''),
    suburb = nullif(btrim(p ->> 'suburb'), ''),
    state = nullif(p ->> 'state', ''),
    postcode = nullif(btrim(p ->> 'postcode'), '')
  where id = v_emp;
end $$;
revoke all on function public.update_my_contact_details(uuid, jsonb) from public, anon;
grant execute on function public.update_my_contact_details(uuid, jsonb) to authenticated;

revoke all on function private.can_manage(uuid, uuid) from public;
revoke all on function private.seed_support_types(uuid) from public;
revoke all on function private.log_shift_event(uuid, uuid, text, uuid, jsonb) from public;
grant execute on function private.can_manage(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------------
-- save_shift: same as 0008 plus support type, service location and contact person
-- ---------------------------------------------------------------------------
create or replace function public.save_shift(p_org uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tz text;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_date date := (p ->> 'date')::date;
  v_start time := (p ->> 'start_time')::time;
  v_end time := (p ->> 'end_time')::time;
  v_participants uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'participant_ids', '[]'::jsonb)) x), '{}');
  v_rec jsonb := p -> 'recurrence';
  v_rec_id uuid;
  v_dates date[];
  v_ids uuid[] := '{}';
  v_new_id uuid;
  d date;
  v_status public.shift_status;
  v_existing public.shifts;
  v_week0 date;
  v_until date;
  v_count int;
  v_freq public.recurrence_frequency;
  v_days smallint[];
  v_support uuid := nullif(p ->> 'support_type_id', '')::uuid;
  v_location uuid := nullif(p ->> 'service_location_id', '')::uuid;
  v_contact uuid := nullif(p ->> 'contact_user_id', '')::uuid;
  v_category public.shift_category;
begin
  if not private.is_manager(p_org) then
    raise exception 'You do not have permission to manage shifts' using errcode = '42501';
  end if;
  select timezone into v_tz from public.organisations where id = p_org;
  if v_date is null or v_start is null or v_end is null then
    raise exception 'Enter a date, start time and finish time' using errcode = '22023';
  end if;
  if v_start = v_end then
    raise exception 'Start and finish times must differ' using errcode = '22023';
  end if;
  if exists (select 1 from public.participants where id = any (v_participants) and (organisation_id <> p_org or archived_at is not null)) then
    raise exception 'One or more participants are archived or not found' using errcode = 'P0002';
  end if;

  -- Support type decides the category (kept for compatibility); a bare category is still accepted.
  if v_support is not null then
    select category into v_category from public.support_types where id = v_support and organisation_id = p_org;
    if not found then raise exception 'Choose a support type' using errcode = 'P0002'; end if;
  else
    v_category := nullif(p ->> 'category', '')::public.shift_category;
    if v_category is null then raise exception 'Choose a support type' using errcode = '22023'; end if;
    select id into v_support from public.support_types
      where organisation_id = p_org and category = v_category and active order by sort_order limit 1;
  end if;
  if v_location is not null and not exists (select 1 from public.service_locations where id = v_location and organisation_id = p_org) then
    raise exception 'Service location not found' using errcode = 'P0002';
  end if;
  if v_contact is not null and not exists (
       select 1 from public.organisation_memberships
       where organisation_id = p_org and user_id = v_contact and status = 'active' and role in ('administrator', 'coordinator')) then
    raise exception 'The contact person must be an active administrator or coordinator' using errcode = '22023';
  end if;

  perform set_config('app.conflict_override_reason', coalesce(nullif(btrim(p ->> 'override_reason'), ''), ''), true);

  -- ------------------------------------------------------------ update
  if v_id is not null then
    select * into v_existing from public.shifts where id = v_id and organisation_id = p_org for update;
    if not found then raise exception 'Shift not found' using errcode = 'P0002'; end if;
    if v_existing.status in ('cancelled', 'completed') then
      raise exception 'A % shift cannot be edited', v_existing.status using errcode = 'P0001';
    end if;
    v_status := case when v_existing.status = 'draft' and p ->> 'status' = 'open' then 'open'::public.shift_status else v_existing.status end;

    update public.shifts set
      title = p ->> 'title',
      category = v_category,
      support_type_id = v_support,
      service_location_id = v_location,
      contact_user_id = coalesce(v_contact, v_existing.contact_user_id),
      status = v_status,
      starts_at = (v_date + v_start) at time zone v_tz,
      ends_at = (v_date + v_end + case when v_end <= v_start then interval '1 day' else interval '0' end) at time zone v_tz,
      description = nullif(p ->> 'description', ''),
      location_name = nullif(p ->> 'location_name', ''),
      address_line1 = nullif(p ->> 'address_line1', ''),
      suburb = nullif(p ->> 'suburb', ''),
      state = nullif(p ->> 'state', ''),
      postcode = nullif(p ->> 'postcode', ''),
      required_workers = coalesce((p ->> 'required_workers')::smallint, 1),
      updated_by = (select auth.uid())
    where id = v_id;

    delete from public.shift_participants where shift_id = v_id and participant_id <> all (v_participants);
    insert into public.shift_participants (organisation_id, shift_id, participant_id)
      select p_org, v_id, x from unnest(v_participants) x on conflict do nothing;
    insert into public.shift_internal_notes (organisation_id, shift_id, notes, updated_by)
      values (p_org, v_id, coalesce(p ->> 'internal_notes', ''), (select auth.uid()))
      on conflict (shift_id) do update set notes = excluded.notes, updated_by = excluded.updated_by, updated_at = now();
    perform private.sync_shift_status(v_id);
    return jsonb_build_object('shift_ids', jsonb_build_array(v_id));
  end if;

  -- ------------------------------------------------------------ create
  v_status := case when p ->> 'status' = 'open' then 'open' else 'draft' end;

  if v_rec is null or v_rec = 'null'::jsonb then
    v_dates := array[v_date];
  else
    v_freq := (v_rec ->> 'frequency')::public.recurrence_frequency;
    v_days := coalesce((select array_agg(x::smallint) from jsonb_array_elements_text(v_rec -> 'by_weekday') x), array[extract(dow from v_date)::smallint]);
    v_until := nullif(v_rec ->> 'until', '')::date;
    v_count := nullif(v_rec ->> 'count', '')::int;
    if v_until is null and v_count is null then
      raise exception 'Choose an end date or a number of shifts for the series' using errcode = '22023';
    end if;
    if v_until is not null and v_until < v_date then
      raise exception 'The series must end on or after the first shift' using errcode = '22023';
    end if;
    v_until := least(coalesce(v_until, v_date + 366), v_date + 366);
    v_count := least(coalesce(v_count, 366), 366);
    v_week0 := v_date - extract(dow from v_date)::int;   -- Sunday of the first week

    select array_agg(g::date order by g) into v_dates
    from (
      select g from generate_series(v_date, v_until, interval '1 day') g
      where v_freq = 'daily'
         or (extract(dow from g)::smallint = any (v_days)
             and (v_freq = 'weekly' or ((g::date - v_week0) / 7) % 2 = 0))
      order by g
      limit v_count
    ) s;
    if v_dates is null then
      raise exception 'The repeat settings produce no shifts' using errcode = '22023';
    end if;

    insert into public.shift_recurrences (organisation_id, frequency, by_weekday, starts_on, ends_on, occurrence_count, created_by)
    values (p_org, v_freq, case when v_freq = 'daily' then '{}' else v_days end, v_date, v_until,
            nullif(v_rec ->> 'count', '')::int, (select auth.uid()))
    returning id into v_rec_id;
  end if;

  foreach d in array v_dates loop
    insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, description, location_name,
                               address_line1, suburb, state, postcode, required_workers, recurrence_id, duplicated_from,
                               created_by, updated_by, support_type_id, service_location_id, contact_user_id)
    values (p_org, p ->> 'title', v_category, v_status,
            (d + v_start) at time zone v_tz,
            (d + v_end + case when v_end <= v_start then interval '1 day' else interval '0' end) at time zone v_tz,
            nullif(p ->> 'description', ''), nullif(p ->> 'location_name', ''), nullif(p ->> 'address_line1', ''),
            nullif(p ->> 'suburb', ''), nullif(p ->> 'state', ''), nullif(p ->> 'postcode', ''),
            coalesce((p ->> 'required_workers')::smallint, 1), v_rec_id, nullif(p ->> 'duplicated_from', '')::uuid,
            (select auth.uid()), (select auth.uid()), v_support, v_location, coalesce(v_contact, (select auth.uid())))
    returning id into v_new_id;

    insert into public.shift_participants (organisation_id, shift_id, participant_id)
      select p_org, v_new_id, x from unnest(v_participants) x;
    if coalesce(p ->> 'internal_notes', '') <> '' then
      insert into public.shift_internal_notes (organisation_id, shift_id, notes, updated_by)
      values (p_org, v_new_id, p ->> 'internal_notes', (select auth.uid()));
    end if;
    v_ids := v_ids || v_new_id;
  end loop;

  return jsonb_build_object('shift_ids', to_jsonb(v_ids));
end $$;

-- ---------------------------------------------------------------------------
-- get_shift_conflicts: same as 0005 plus credentials required by the support type
-- ---------------------------------------------------------------------------
create or replace function public.get_shift_conflicts(p_shift uuid, p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shifts;
  e public.employees;
  tz text;
  v_out jsonb := '[]'::jsonb;
  r record;
  local_start timestamp;
  local_end timestamp;
  d date;
  seg_start timestamp;
  seg_end timestamp;
  covered boolean := true;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or not private.is_manager(s.organisation_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  select * into e from public.employees where id = p_employee and organisation_id = s.organisation_id;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  select timezone into tz from public.organisations where id = s.organisation_id;

  if e.status <> 'active' then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','worker_inactive','message', 'Worker is ' || replace(e.status::text,'_',' ')));
  end if;

  if e.ndis_screening_status <> 'cleared'
     or (e.ndis_screening_expiry is not null and e.ndis_screening_expiry < (s.starts_at at time zone tz)::date) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','screening_not_cleared',
      'message','NDIS Worker Screening Check is not cleared or expires before this shift'));
  end if;

  -- Credentials required by the shift's support type: held, and not expiring before the shift.
  for r in
    select req.kind from public.support_type_requirements req
    where req.support_type_id = s.support_type_id and req.mandatory
      and not exists (
        select 1 from public.employee_certifications c
        where c.employee_id = p_employee and c.kind = req.kind
          and (c.expires_on is null or c.expires_on >= (s.starts_at at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','missing_credential','kind', r.kind,
      'message','Missing or expired credential required for this support type: ' || replace(r.kind::text, '_', ' ')));
  end loop;

  -- Overlapping live assignments
  for r in
    select o.id, o.title, o.starts_at,
           exists (select 1 from public.shift_participants op where op.shift_id = o.id
                   and op.participant_id not in (select sp.participant_id from public.shift_participants sp where sp.shift_id = s.id)) as other_participants
    from public.shift_assignments a
    join public.shifts o on o.id = a.shift_id
    where a.employee_id = p_employee
      and a.status in ('offered','assigned','accepted')
      and o.id <> s.id
      and o.status <> 'cancelled'
      and o.starts_at < s.ends_at and o.ends_at > s.starts_at
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','overlapping_shift','shift_id', r.id,
      'message','Overlaps "' || r.title || '" at ' || to_char(r.starts_at at time zone tz, 'HH24:MI')));
    if r.other_participants then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','multiple_participants','shift_id', r.id,
        'message','Worker would be supporting different participants at the same time'));
    end if;
  end loop;

  -- Unavailability and leave
  for r in
    select u.kind, u.status from public.employee_unavailability u
    where u.employee_id = p_employee and u.status in ('approved','pending')
      and u.starts_at < s.ends_at and u.ends_at > s.starts_at
  loop
    if r.status = 'approved' then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','unavailable',
        'message', case when r.kind = 'leave' then 'Worker is on approved leave' else 'Worker marked as unavailable' end));
    else
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','leave_pending','message','Worker has a pending leave request'));
    end if;
  end loop;

  -- Weekly availability, evaluated in the organisation's local time.
  if not exists (select 1 from public.employee_availability where employee_id = p_employee) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','no_availability','message','Worker has no availability recorded'));
  else
    local_start := s.starts_at at time zone tz;
    local_end   := s.ends_at   at time zone tz;
    d := local_start::date;
    while d < local_end::date or (d = local_end::date and local_end > d::timestamp) loop
      seg_start := greatest(local_start, d::timestamp);
      seg_end   := least(local_end, (d + 1)::timestamp);
      if not exists (
        select 1 from public.employee_availability av
        where av.employee_id = p_employee
          and av.day_of_week = extract(dow from d)::int
          and (av.effective_from is null or av.effective_from <= d)
          and (av.effective_to   is null or av.effective_to   >= d)
          and av.start_time <= seg_start::time
          and (av.end_time = time '00:00'
               or (seg_end < (d + 1)::timestamp and av.end_time >= seg_end::time))
      ) then
        covered := false;
      end if;
      d := d + 1;
    end loop;
    if not covered then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','outside_availability','message','Shift is outside the worker''s recorded availability'));
    end if;
  end if;

  return v_out;
end $$;
