-- 0015 Shift attendance (CareRoster 1.0.7)
--   * shift_attendance: one row per allocation; clock in/out with server time
--   * attendance_corrections: append-only history of every change a manager makes
--   * attendance_exceptions: late, early, missed, no-show, cancellations, interruptions
--   * clock_in / clock_out / correct_attendance / record_attendance_exception /
--     resolve_attendance_exception / detect_missed_attendance
--   * shifts move to in_progress on the first clock-in and completed when every
--     allocated worker has clocked out (or been recorded as a no-show / cancellation)
-- Location evidence is captured only inside clock_in/clock_out, only when the
-- organisation has turned it on AND the worker ticked consent on the device.

alter table public.organisations
  add column attendance_location_enabled boolean not null default false;

-- Composite key so attendance can reference an allocation within the same organisation.
alter table public.shift_assignments add constraint shift_assignments_org_id_key unique (organisation_id, id);

create type public.attendance_method as enum ('worker_app', 'manager_entry');
create type public.attendance_exception_kind as enum (
  'late_arrival', 'early_departure', 'missed_clock_in', 'missed_clock_out', 'worker_no_show',
  'participant_cancellation', 'worker_cancellation', 'interrupted_shift', 'emergency_termination');
create type public.exception_status as enum ('open', 'resolved');

create table public.shift_attendance (
  id                   uuid primary key default gen_random_uuid(),
  organisation_id      uuid not null,
  shift_id             uuid not null,
  assignment_id        uuid not null,
  employee_id          uuid not null,
  clock_in_at          timestamptz,
  clock_out_at         timestamptz,
  clock_in_method      public.attendance_method,
  clock_out_method     public.attendance_method,
  clock_in_location    jsonb,
  clock_out_location   jsonb,
  shift_completed      boolean,
  incomplete_tasks     text check (char_length(incomplete_tasks) <= 2000),
  clock_in_request_id  uuid,
  clock_out_request_id uuid,
  worked_minutes       integer generated always as (
                         case when clock_in_at is not null and clock_out_at is not null
                              then (extract(epoch from (clock_out_at - clock_in_at)) / 60)::integer end) stored,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (assignment_id),
  unique (organisation_id, id),
  check (clock_out_at is null or clock_in_at is not null),
  check (clock_out_at is null or clock_out_at > clock_in_at),
  check (clock_out_at is null or clock_out_at - clock_in_at <= interval '36 hours'),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, assignment_id) references public.shift_assignments (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete restrict
);
create unique index shift_attendance_in_request_key on public.shift_attendance (clock_in_request_id) where clock_in_request_id is not null;
create unique index shift_attendance_out_request_key on public.shift_attendance (clock_out_request_id) where clock_out_request_id is not null;
create index shift_attendance_shift_idx on public.shift_attendance (organisation_id, shift_id);
create index shift_attendance_employee_idx on public.shift_attendance (organisation_id, employee_id, clock_in_at desc);

create table public.attendance_corrections (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  attendance_id    uuid not null,
  field            text not null check (field in ('clock_in_at', 'clock_out_at')),
  old_value        timestamptz,
  new_value        timestamptz,
  reason           text not null check (char_length(btrim(reason)) between 5 and 1000),
  corrected_by     uuid references auth.users(id) on delete set null,
  corrected_at     timestamptz not null default now(),
  foreign key (organisation_id, attendance_id) references public.shift_attendance (organisation_id, id) on delete cascade
);
create index attendance_corrections_attendance_idx on public.attendance_corrections (attendance_id, corrected_at);
create index attendance_corrections_by_idx on public.attendance_corrections (corrected_by) where corrected_by is not null;

create table public.attendance_exceptions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  shift_id         uuid not null,
  assignment_id    uuid,
  employee_id      uuid,
  kind             public.attendance_exception_kind not null,
  reason           text not null check (char_length(btrim(reason)) between 3 and 1000),
  status           public.exception_status not null default 'open',
  recorded_by      uuid references auth.users(id) on delete set null,   -- null = detected by the system
  recorded_at      timestamptz not null default now(),
  resolved_by      uuid references auth.users(id) on delete set null,
  resolved_at      timestamptz,
  resolution       text check (char_length(resolution) <= 1000),
  check ((status = 'resolved') = (resolved_at is not null)),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, assignment_id) references public.shift_assignments (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete restrict
);
create index attendance_exceptions_shift_idx on public.attendance_exceptions (organisation_id, shift_id);
create index attendance_exceptions_open_idx on public.attendance_exceptions (organisation_id, recorded_at desc) where status = 'open';
create index attendance_exceptions_employee_idx on public.attendance_exceptions (organisation_id, employee_id) where employee_id is not null;
create index attendance_exceptions_recorded_by_idx on public.attendance_exceptions (recorded_by) where recorded_by is not null;
create index attendance_exceptions_resolved_by_idx on public.attendance_exceptions (resolved_by) where resolved_by is not null;
-- System detection runs repeatedly; it may raise each missed-clock exception only once per allocation.
create unique index attendance_exceptions_detected_key on public.attendance_exceptions (assignment_id, kind)
  where kind in ('missed_clock_in', 'missed_clock_out');

create trigger set_updated_at before update on public.shift_attendance for each row execute function private.set_updated_at();
-- Redacted: the audit log records who changed attendance and when; values (incl. any location) live only in the table/corrections.
create trigger audit after insert or update or delete on public.shift_attendance for each row execute function private.audit_row('redact');
create trigger audit after insert or update or delete on public.attendance_exceptions for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- RLS: read only; every write goes through the functions below.
-- ---------------------------------------------------------------------------
alter table public.shift_attendance       enable row level security;
alter table public.attendance_corrections enable row level security;
alter table public.attendance_exceptions  enable row level security;
revoke all on public.shift_attendance, public.attendance_corrections, public.attendance_exceptions from anon;
revoke insert, update, delete on public.shift_attendance, public.attendance_corrections, public.attendance_exceptions from authenticated;
grant select on public.shift_attendance, public.attendance_corrections, public.attendance_exceptions to authenticated;

create policy att_select on public.shift_attendance for select to authenticated
  using (organisation_id in (select private.managed_org_ids()) or employee_id in (select private.my_employee_ids()));
-- Workers see corrections made to their own attendance (transparency about changes to their hours).
create policy attc_select on public.attendance_corrections for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or attendance_id in (select a.id from public.shift_attendance a where a.employee_id in (select private.my_employee_ids())));
create policy atte_select on public.attendance_exceptions for select to authenticated
  using (organisation_id in (select private.managed_org_ids()) or employee_id in (select private.my_employee_ids()));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Keep only {lat, lng, accuracy_m} with sane ranges; anything else is dropped.
create or replace function private.clean_location(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare lat numeric; lng numeric; acc numeric;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  begin
    lat := (p ->> 'lat')::numeric; lng := (p ->> 'lng')::numeric; acc := nullif(p ->> 'accuracy_m', '')::numeric;
  exception when others then return null;
  end;
  if lat is null or lng is null or lat not between -90 and 90 or lng not between -180 and 180 then return null; end if;
  return jsonb_build_object('lat', round(lat, 6), 'lng', round(lng, 6), 'accuracy_m', case when acc between 0 and 100000 then round(acc) end);
end $$;

-- The caller's own live allocation, locked. Raises if it isn't theirs.
create or replace function private.my_assignment_for_update(p_assignment uuid)
returns public.shift_assignments language plpgsql security definer set search_path = '' as $$
declare a public.shift_assignments;
begin
  select * into a from public.shift_assignments
  where id = p_assignment and employee_id in (select private.my_employee_ids())
  for update;
  if not found then raise exception 'Shift not found' using errcode = 'P0002'; end if;
  return a;
end $$;

-- Notify the shift's contact person (or every manager if none) about an attendance event.
create or replace function private.notify_shift_managers(p_shift uuid, p_type public.notification_type, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.shifts; r record;
begin
  select * into s from public.shifts where id = p_shift;
  for r in
    select m.user_id from public.organisation_memberships m
    where m.organisation_id = s.organisation_id and m.status = 'active'
      and (m.user_id = s.contact_user_id
           or (s.contact_user_id is null and m.role in ('administrator', 'coordinator')))
  loop
    perform private.notify(s.organisation_id, r.user_id, p_type, p_title, p_body, 'shift', s.id);
  end loop;
end $$;

-- in_progress on first clock-in; completed once every live allocation is finished.
create or replace function private.update_shift_progress(p_shift uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.shifts; v_started boolean; v_open int;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or s.status in ('cancelled', 'draft') then return; end if;
  select exists (select 1 from public.shift_attendance where shift_id = p_shift and clock_in_at is not null) into v_started;
  if not v_started then return; end if;

  select count(*) into v_open
  from public.shift_assignments a
  where a.shift_id = p_shift and a.status in ('assigned', 'accepted')
    and not exists (select 1 from public.shift_attendance t where t.assignment_id = a.id and t.clock_out_at is not null)
    and not exists (select 1 from public.attendance_exceptions x where x.assignment_id = a.id
                    and x.kind in ('worker_no_show', 'worker_cancellation'));

  if v_open = 0 and s.status <> 'completed' then
    update public.shifts set status = 'completed' where id = p_shift;
    perform private.log_shift_event(s.organisation_id, p_shift, 'completed');
  elsif v_open > 0 and s.status not in ('in_progress', 'completed') then
    update public.shifts set status = 'in_progress' where id = p_shift;
    perform private.log_shift_event(s.organisation_id, p_shift, 'started');
  end if;
end $$;

create or replace function private.add_exception(
  p_shift public.shifts, p_assignment uuid, p_employee uuid, p_kind public.attendance_exception_kind, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.attendance_exceptions (organisation_id, shift_id, assignment_id, employee_id, kind, reason, recorded_by)
  values (p_shift.organisation_id, p_shift.id, p_assignment, p_employee, p_kind, btrim(p_reason), (select auth.uid()))
  returning id into v_id;
  perform private.log_shift_event(p_shift.organisation_id, p_shift.id, 'exception_recorded', p_employee,
    jsonb_build_object('kind', p_kind, 'reason', btrim(p_reason)));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Clock in
-- ---------------------------------------------------------------------------
create or replace function public.clock_in(
  p_assignment uuid, p_request_id uuid, p_location jsonb default null, p_late_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  t public.shift_attendance;
  v_now timestamptz := now();
  v_loc jsonb;
  v_late_min int;
begin
  if p_request_id is null then raise exception 'Missing request id' using errcode = '22023'; end if;
  -- Same request repeated (e.g. after a dropped connection): return what was recorded.
  select * into t from public.shift_attendance where clock_in_request_id = p_request_id;
  if found then
    if t.employee_id not in (select private.my_employee_ids()) then raise exception 'Shift not found' using errcode = 'P0002'; end if;
    return to_jsonb(t);
  end if;

  a := private.my_assignment_for_update(p_assignment);
  if a.status not in ('assigned', 'accepted') then
    raise exception 'Accept the shift before clocking in' using errcode = 'P0001';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled', 'draft', 'completed') then
    raise exception 'This shift is %', s.status using errcode = 'P0001';
  end if;
  if v_now < s.starts_at - interval '60 minutes' then
    raise exception 'You can clock in from 60 minutes before the shift starts' using errcode = 'P0001';
  end if;
  if v_now > s.ends_at then
    raise exception 'This shift has ended. Ask your coordinator to record your attendance' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.shift_attendance where assignment_id = a.id and clock_in_at is not null) then
    raise exception 'You have already clocked in to this shift' using errcode = 'P0001';
  end if;
  -- Not on two shifts at once.
  if exists (select 1 from public.shift_attendance o where o.employee_id = a.employee_id and o.assignment_id <> a.id
             and o.clock_in_at is not null and o.clock_out_at is null) then
    raise exception 'Clock out of your other shift first' using errcode = 'P0001';
  end if;

  v_late_min := floor(extract(epoch from (v_now - s.starts_at)) / 60);
  if v_late_min > 10 and coalesce(char_length(btrim(p_late_reason)), 0) < 3 then
    raise exception 'LATE_REASON_REQUIRED' using errcode = 'P0001', detail = v_late_min::text;
  end if;

  if (select attendance_location_enabled from public.organisations where id = s.organisation_id) then
    v_loc := private.clean_location(p_location);
    if v_loc is not null then v_loc := v_loc || jsonb_build_object('captured_at', v_now); end if;
  end if;

  insert into public.shift_attendance (organisation_id, shift_id, assignment_id, employee_id, clock_in_at, clock_in_method,
                                       clock_in_location, clock_in_request_id)
  values (s.organisation_id, s.id, a.id, a.employee_id, v_now, 'worker_app', v_loc, p_request_id)
  on conflict (assignment_id) do update
    set clock_in_at = excluded.clock_in_at, clock_in_method = excluded.clock_in_method,
        clock_in_location = excluded.clock_in_location, clock_in_request_id = excluded.clock_in_request_id
    where public.shift_attendance.clock_in_at is null
  returning * into t;
  if t.id is null then raise exception 'You have already clocked in to this shift' using errcode = 'P0001'; end if;

  perform private.log_shift_event(s.organisation_id, s.id, 'clocked_in', a.employee_id,
    case when v_loc is not null then jsonb_build_object('location', true) end);
  if v_late_min > 10 then
    perform private.add_exception(s, a.id, a.employee_id, 'late_arrival', p_late_reason || ' (' || v_late_min || ' min late)');
  end if;
  perform private.update_shift_progress(s.id);
  return to_jsonb(t);
end $$;

-- ---------------------------------------------------------------------------
-- Clock out
-- ---------------------------------------------------------------------------
create or replace function public.clock_out(
  p_assignment uuid, p_request_id uuid, p_completed boolean, p_incomplete_tasks text default null,
  p_early_reason text default null, p_location jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  t public.shift_attendance;
  v_now timestamptz := now();
  v_loc jsonb;
  v_early_min int;
begin
  if p_request_id is null then raise exception 'Missing request id' using errcode = '22023'; end if;
  select * into t from public.shift_attendance where clock_out_request_id = p_request_id;
  if found then
    if t.employee_id not in (select private.my_employee_ids()) then raise exception 'Shift not found' using errcode = 'P0002'; end if;
    return to_jsonb(t);
  end if;

  a := private.my_assignment_for_update(p_assignment);
  select * into s from public.shifts where id = a.shift_id;
  select * into t from public.shift_attendance where assignment_id = a.id for update;
  if not found or t.clock_in_at is null then
    raise exception 'Clock in before clocking out' using errcode = 'P0001';
  end if;
  if t.clock_out_at is not null then
    raise exception 'You have already clocked out of this shift' using errcode = 'P0001';
  end if;
  if p_completed is null then
    raise exception 'Say whether the shift was completed' using errcode = '22023';
  end if;
  if not p_completed and coalesce(char_length(btrim(p_incomplete_tasks)), 0) < 3 then
    raise exception 'Describe what was not completed' using errcode = '22023';
  end if;
  if v_now <= t.clock_in_at then
    raise exception 'Clock-out must be after clock-in' using errcode = 'P0001';
  end if;
  v_early_min := floor(extract(epoch from (s.ends_at - v_now)) / 60);
  if v_early_min > 10 and coalesce(char_length(btrim(p_early_reason)), 0) < 3 then
    raise exception 'EARLY_REASON_REQUIRED' using errcode = 'P0001', detail = v_early_min::text;
  end if;

  if (select attendance_location_enabled from public.organisations where id = s.organisation_id) then
    v_loc := private.clean_location(p_location);
    if v_loc is not null then v_loc := v_loc || jsonb_build_object('captured_at', v_now); end if;
  end if;

  update public.shift_attendance
     set clock_out_at = v_now, clock_out_method = 'worker_app', clock_out_location = v_loc,
         clock_out_request_id = p_request_id, shift_completed = p_completed,
         incomplete_tasks = case when p_completed then null else btrim(p_incomplete_tasks) end
   where id = t.id
   returning * into t;

  perform private.log_shift_event(s.organisation_id, s.id, 'clocked_out', a.employee_id,
    jsonb_build_object('completed', p_completed, 'worked_minutes', t.worked_minutes));
  if v_early_min > 10 then
    perform private.add_exception(s, a.id, a.employee_id, 'early_departure', p_early_reason || ' (' || v_early_min || ' min early)');
    perform private.notify_shift_managers(s.id, 'attendance_exception', 'Early finish recorded', private.shift_label(s.id));
  end if;
  if not p_completed then
    perform private.notify_shift_managers(s.id, 'attendance_exception', 'Shift not fully completed', private.shift_label(s.id));
  end if;
  perform private.update_shift_progress(s.id);
  return to_jsonb(t);
end $$;

-- ---------------------------------------------------------------------------
-- Coordinator / administrator correction (also records attendance that was
-- never clocked). Every changed value is kept in attendance_corrections.
-- ---------------------------------------------------------------------------
create or replace function public.correct_attendance(
  p_assignment uuid, p_clock_in timestamptz, p_clock_out timestamptz, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  t public.shift_attendance;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_changed boolean := false;
begin
  select * into a from public.shift_assignments where id = p_assignment for update;
  if not found or not private.can_manage(a.organisation_id) then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Give a reason for the correction (at least 5 characters)' using errcode = '22023';
  end if;
  if p_clock_in is null then
    raise exception 'Enter the start time' using errcode = '22023';
  end if;
  if p_clock_out is not null and p_clock_out <= p_clock_in then
    raise exception 'The finish must be after the start' using errcode = '22023';
  end if;
  if p_clock_in > now() + interval '5 minutes' or p_clock_out > now() + interval '5 minutes' then
    raise exception 'Attendance cannot be recorded in the future' using errcode = '22023';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled', 'draft') then
    raise exception 'This shift is %', s.status using errcode = 'P0001';
  end if;

  select * into t from public.shift_attendance where assignment_id = a.id for update;
  if not found then
    insert into public.shift_attendance (organisation_id, shift_id, assignment_id, employee_id)
    values (a.organisation_id, a.shift_id, a.id, a.employee_id) returning * into t;
  end if;

  if t.clock_in_at is distinct from p_clock_in then
    insert into public.attendance_corrections (organisation_id, attendance_id, field, old_value, new_value, reason, corrected_by)
    values (t.organisation_id, t.id, 'clock_in_at', t.clock_in_at, p_clock_in, v_reason, (select auth.uid()));
    v_changed := true;
  end if;
  if t.clock_out_at is distinct from p_clock_out then
    insert into public.attendance_corrections (organisation_id, attendance_id, field, old_value, new_value, reason, corrected_by)
    values (t.organisation_id, t.id, 'clock_out_at', t.clock_out_at, p_clock_out, v_reason, (select auth.uid()));
    v_changed := true;
  end if;
  if not v_changed then return to_jsonb(t); end if;

  update public.shift_attendance
     set clock_in_at = p_clock_in,
         clock_in_method = case when clock_in_at is distinct from p_clock_in then 'manager_entry'::public.attendance_method else clock_in_method end,
         clock_out_at = p_clock_out,
         clock_out_method = case when p_clock_out is null then null
                                 when clock_out_at is distinct from p_clock_out then 'manager_entry'::public.attendance_method
                                 else clock_out_method end
   where id = t.id
   returning * into t;

  perform private.log_shift_event(s.organisation_id, s.id, 'attendance_corrected', a.employee_id, jsonb_build_object('reason', v_reason));
  perform private.notify(s.organisation_id, (select user_id from public.employees where id = a.employee_id),
    'attendance_corrected', 'Your attendance was corrected', private.shift_label(s.id) || ' · ' || v_reason, 'shift', s.id);
  -- A recorded time resolves any open missed-clock exception for this allocation.
  update public.attendance_exceptions
     set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid()), resolution = 'Attendance recorded: ' || v_reason
   where assignment_id = a.id and status = 'open'
     and ((kind = 'missed_clock_in') or (kind = 'missed_clock_out' and t.clock_out_at is not null));
  perform private.update_shift_progress(s.id);
  return to_jsonb(t);
end $$;

-- ---------------------------------------------------------------------------
-- Record an exception. Workers: only for their own allocation, and only kinds
-- they would know about. Managers: any kind on any shift they manage.
-- ---------------------------------------------------------------------------
create or replace function public.record_attendance_exception(
  p_shift uuid, p_assignment uuid, p_kind public.attendance_exception_kind, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  a public.shift_assignments;
  v_manager boolean;
  v_id uuid;
begin
  select * into s from public.shifts where id = p_shift;
  if not found then raise exception 'Shift not found' using errcode = 'P0002'; end if;
  v_manager := private.can_manage(s.organisation_id);
  if p_assignment is not null then
    select * into a from public.shift_assignments where id = p_assignment and shift_id = p_shift;
    if not found then raise exception 'Allocation not found' using errcode = 'P0002'; end if;
  end if;
  if not v_manager then
    if a.id is null or a.employee_id not in (select private.my_employee_ids()) or a.status not in ('assigned', 'accepted') then
      raise exception 'Shift not found' using errcode = 'P0002';
    end if;
    if p_kind not in ('participant_cancellation', 'interrupted_shift', 'emergency_termination', 'worker_cancellation') then
      raise exception 'Only a coordinator can record this kind of exception' using errcode = '42501';
    end if;
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then
    raise exception 'Describe what happened' using errcode = '22023';
  end if;
  if p_kind in ('worker_no_show', 'worker_cancellation', 'late_arrival', 'early_departure', 'missed_clock_in', 'missed_clock_out')
     and a.id is null then
    raise exception 'Choose the worker this applies to' using errcode = '22023';
  end if;

  v_id := private.add_exception(s, a.id, a.employee_id, p_kind, p_reason);
  if not v_manager then
    perform private.notify_shift_managers(s.id, 'attendance_exception',
      initcap(replace(p_kind::text, '_', ' ')) || ' reported', private.shift_label(s.id));
  end if;
  perform private.update_shift_progress(s.id);
  return v_id;
end $$;

create or replace function public.resolve_attendance_exception(p_exception uuid, p_resolution text)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.attendance_exceptions;
begin
  select * into x from public.attendance_exceptions where id = p_exception for update;
  if not found or not private.can_manage(x.organisation_id) then
    raise exception 'Exception not found' using errcode = 'P0002';
  end if;
  if x.status = 'resolved' then return; end if;
  if coalesce(char_length(btrim(p_resolution)), 0) < 3 then
    raise exception 'Describe how it was resolved' using errcode = '22023';
  end if;
  update public.attendance_exceptions
     set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid()), resolution = btrim(p_resolution)
   where id = x.id;
end $$;

-- ---------------------------------------------------------------------------
-- Missed clock-in (30 min after start) and missed clock-out (60 min after end).
-- Safe to run repeatedly: each is raised once per allocation. Runs every 15
-- minutes via pg_cron where available; managers can also trigger it.
-- ---------------------------------------------------------------------------
create or replace function private.detect_missed_attendance(p_org uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare n int := 0; m int;
begin
  insert into public.attendance_exceptions (organisation_id, shift_id, assignment_id, employee_id, kind, reason)
  select a.organisation_id, a.shift_id, a.id, a.employee_id, 'missed_clock_in', 'No clock-in 30 minutes after the shift started'
  from public.shift_assignments a
  join public.shifts s on s.id = a.shift_id
  where a.status in ('assigned', 'accepted') and s.status not in ('cancelled', 'draft')
    and (p_org is null or a.organisation_id = p_org)
    and s.starts_at < now() - interval '30 minutes' and s.starts_at > now() - interval '7 days'
    and not exists (select 1 from public.shift_attendance t where t.assignment_id = a.id and t.clock_in_at is not null)
    and not exists (select 1 from public.attendance_exceptions x where x.assignment_id = a.id
                    and x.kind in ('worker_no_show', 'worker_cancellation', 'participant_cancellation'))
  on conflict do nothing;
  get diagnostics m = row_count; n := n + m;

  insert into public.attendance_exceptions (organisation_id, shift_id, assignment_id, employee_id, kind, reason)
  select t.organisation_id, t.shift_id, t.assignment_id, t.employee_id, 'missed_clock_out', 'No clock-out 60 minutes after the shift ended'
  from public.shift_attendance t
  join public.shifts s on s.id = t.shift_id
  where t.clock_in_at is not null and t.clock_out_at is null and s.status <> 'cancelled'
    and (p_org is null or t.organisation_id = p_org)
    and s.ends_at < now() - interval '60 minutes' and s.ends_at > now() - interval '7 days'
  on conflict do nothing;
  get diagnostics m = row_count; n := n + m;
  return n;
end $$;

create or replace function public.refresh_attendance_exceptions(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage(p_org) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return private.detect_missed_attendance(p_org);
end $$;

-- Organisation setting (administrators only).
create or replace function public.set_attendance_location(p_org uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_org) then raise exception 'Only administrators can change this' using errcode = '42501'; end if;
  update public.organisations set attendance_location_enabled = coalesce(p_enabled, false) where id = p_org;
end $$;

revoke all on function public.clock_in(uuid, uuid, jsonb, text) from public, anon;
revoke all on function public.clock_out(uuid, uuid, boolean, text, text, jsonb) from public, anon;
revoke all on function public.correct_attendance(uuid, timestamptz, timestamptz, text) from public, anon;
revoke all on function public.record_attendance_exception(uuid, uuid, public.attendance_exception_kind, text) from public, anon;
revoke all on function public.resolve_attendance_exception(uuid, text) from public, anon;
revoke all on function public.refresh_attendance_exceptions(uuid) from public, anon;
revoke all on function public.set_attendance_location(uuid, boolean) from public, anon;
grant execute on function public.clock_in(uuid, uuid, jsonb, text) to authenticated;
grant execute on function public.clock_out(uuid, uuid, boolean, text, text, jsonb) to authenticated;
grant execute on function public.correct_attendance(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.record_attendance_exception(uuid, uuid, public.attendance_exception_kind, text) to authenticated;
grant execute on function public.resolve_attendance_exception(uuid, text) to authenticated;
grant execute on function public.refresh_attendance_exceptions(uuid) to authenticated;
grant execute on function public.set_attendance_location(uuid, boolean) to authenticated;
revoke all on function private.detect_missed_attendance(uuid) from public;
revoke all on function private.my_assignment_for_update(uuid) from public;
revoke all on function private.add_exception(public.shifts, uuid, uuid, public.attendance_exception_kind, text) from public;
revoke all on function private.update_shift_progress(uuid) from public;
revoke all on function private.notify_shift_managers(uuid, public.notification_type, text, text) from public;

-- Run detection every 15 minutes where pg_cron exists (Supabase); skipped elsewhere (tests).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('careroster-detect-missed-attendance', '*/15 * * * *', 'select private.detect_missed_attendance()');
  end if;
end $$;
