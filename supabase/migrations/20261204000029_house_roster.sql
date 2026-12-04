-- =============================================================================
-- 1.1.8 — House roster: recurring patterns, preview, publish and changes
--
-- No new shift system. A house roster pattern is a shift_recurrences row with
-- a template (house, worker, times, days, period). Publishing creates ordinary
-- shifts and assignments, so statuses, availability, leave and conflict
-- checks, override rules, notifications, shift history, attendance and audit
-- all apply as they do for every other shift.
--
--   preview_house_pattern   dates and conflicts, writes nothing
--   publish_house_pattern   creates the pattern and its shifts (bounded:
--                           an end date is required, at most 366 days)
--   extend_house_pattern    adds dates up to a later end date
--   change_house_pattern    this-and-future or whole-pattern changes (times,
--                           worker, title, workers needed). Shifts that have
--                           started, finished or been cancelled are never
--                           changed; the result says how many were left alone
--   end_house_pattern       cancels the pattern's shifts after a date
--
-- "This shift only" is the existing single-shift edit.
-- Workers get one summary notification per change instead of one per shift.
-- =============================================================================

alter table public.shift_recurrences
  add column location_id       uuid,
  add column employee_id       uuid references public.employees(id) on delete set null,
  add column title             text check (title is null or char_length(title) between 1 and 120),
  add column support_type_id   uuid,
  add column start_time        time,
  add column end_time          time,
  add column required_workers  smallint check (required_workers is null or required_workers between 1 and 20),
  add column participant_ids   uuid[] not null default '{}',
  add column ended_at          timestamptz,
  add column ended_reason      text,
  add constraint shift_recurrences_location_fk foreign key (organisation_id, location_id)
    references public.service_locations (organisation_id, id),
  add constraint shift_recurrences_house_template check (
    location_id is null or (start_time is not null and end_time is not null and start_time <> end_time and ends_on is not null));
create index shift_recurrences_location_idx on public.shift_recurrences (location_id) where location_id is not null;
create index shift_recurrences_employee_idx on public.shift_recurrences (employee_id) where employee_id is not null;

-- Bulk roster work sends one summary per worker instead of one per shift.
create or replace function private.notify(
  p_org uuid, p_user uuid, p_type public.notification_type, p_title text, p_body text, p_entity_type text, p_entity uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (organisation_id, recipient_user_id, type, title, body, entity_type, entity_id)
  select p_org, p_user, p_type, p_title, p_body, p_entity_type, p_entity
  where p_user is not null
    and p_user is distinct from (select auth.uid())   -- don't notify people about their own action
    and coalesce(current_setting('app.quiet_notifications', true), '') <> 'on'
    and exists (select 1 from public.organisation_memberships m
                where m.organisation_id = p_org and m.user_id = p_user and m.status = 'active');
$$;
-- Conflicts for a worker over a time range: the checks get_shift_conflicts has
-- always made, now usable for shifts that don't exist yet (roster preview).
-- p_shift (optional) is the shift being checked, excluded from overlaps.
create or replace function private.worker_conflicts(
  p_org uuid, p_employee uuid, p_starts timestamptz, p_ends timestamptz, p_support_type uuid, p_shift uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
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
  select * into e from public.employees where id = p_employee and organisation_id = p_org;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  select timezone into tz from public.organisations where id = p_org;

  if e.status <> 'active' then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','worker_inactive','message', 'Worker is ' || replace(e.status::text,'_',' ')));
  end if;

  if e.ndis_screening_status <> 'cleared'
     or (e.ndis_screening_expiry is not null and e.ndis_screening_expiry < (p_starts at time zone tz)::date) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','screening_not_cleared',
      'message','NDIS Worker Screening Check is not cleared or expires before this shift'));
  end if;

  -- Credentials required by the shift's support type: held, and not expiring before the shift.
  for r in
    select req.kind from public.support_type_requirements req
    where req.support_type_id = p_support_type and req.mandatory
      and not exists (
        select 1 from public.employee_certifications c
        where c.employee_id = p_employee and c.kind = req.kind
          and (c.expires_on is null or c.expires_on >= (p_starts at time zone tz)::date))
      -- An approved document in a category that counts as this credential also satisfies it.
      and not exists (
        select 1 from public.employee_documents d
        join public.document_categories dc on dc.id = d.category_id
        where d.employee_id = p_employee and dc.certification_kind = req.kind and d.status = 'approved'
          and (d.expires_on is null or d.expires_on >= (p_starts at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','missing_credential','kind', r.kind,
      'message','Missing or expired credential required for this support type: ' || replace(r.kind::text, '_', ' ')));
  end loop;

  -- Document categories the organisation set to block rostering: the worker
  -- needs an approved document that is still valid on the day of the shift.
  for r in
    select dc.name,
           exists (select 1 from public.employee_documents d
                   where d.employee_id = p_employee and d.category_id = dc.id and d.status = 'approved') as held
    from public.document_categories dc
    where dc.organisation_id = p_org and dc.active and dc.blocks_rostering
      and not exists (
        select 1 from public.employee_documents d
        where d.employee_id = p_employee and d.category_id = dc.id and d.status = 'approved'
          and (d.expires_on is null or d.expires_on >= (p_starts at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'code', case when r.held then 'document_expired' else 'document_missing' end,
      'message', case when r.held then r.name || ' has expired by the day of this shift'
                      else 'No approved ' || r.name || ' on file' end));
  end loop;

  -- Overlapping live assignments
  for r in
    select o.id, o.title, o.starts_at,
           exists (select 1 from public.shift_participants op where op.shift_id = o.id
                   and op.participant_id not in (select sp.participant_id from public.shift_participants sp where sp.shift_id = p_shift)) as other_participants
    from public.shift_assignments a
    join public.shifts o on o.id = a.shift_id
    where a.employee_id = p_employee
      and a.status in ('offered','assigned','accepted')
      and o.id is distinct from p_shift
      and o.status <> 'cancelled'
      and o.starts_at < p_ends and o.ends_at > p_starts
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','overlapping_shift','shift_id', r.id,
      'message','Overlaps "' || r.title || '" at ' || to_char(r.starts_at at time zone tz, 'HH24:MI')));
    if r.other_participants and p_shift is not null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','multiple_participants','shift_id', r.id,
        'message','Worker would be supporting different participants at the same time'));
    end if;
  end loop;

  -- Unavailability and leave
  for r in
    select u.kind, u.status from public.employee_unavailability u
    where u.employee_id = p_employee and u.status in ('approved','pending')
      and u.starts_at < p_ends and u.ends_at > p_starts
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
    local_start := p_starts at time zone tz;
    local_end   := p_ends   at time zone tz;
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
end $function$;

-- Unchanged behaviour: permission check, then the shared checks.
create or replace function public.get_shift_conflicts(p_shift uuid, p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or not private.has_permission_at(s.organisation_id, 'shifts.view_all', s.service_location_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  return private.worker_conflicts(s.organisation_id, p_employee, s.starts_at, s.ends_at, s.support_type_id, s.id);
end $function$;

-- ---------------------------------------------------------------------------
-- Pattern dates: same rules as the shift form's repeat (save_shift)
-- ---------------------------------------------------------------------------
create or replace function private.pattern_dates(p_from date, p_until date, p_freq public.recurrence_frequency, p_days smallint[], p_anchor date)
returns setof date language sql immutable set search_path = '' as $$
  select g::date from generate_series(p_from, p_until, interval '1 day') g
  where p_freq = 'daily'
     or (extract(dow from g)::smallint = any (p_days)
         and (p_freq = 'weekly'
              or ((g::date - (p_anchor - extract(dow from p_anchor)::int)) / 7) % 2 = 0))
  order by 1;
$$;

-- Validate a pattern request. Returns the cleaned values.
create or replace function private.check_house_pattern(p jsonb)
returns table (org uuid, loc uuid, emp uuid, tz text, freq public.recurrence_frequency, days smallint[],
               st time, et time, d0 date, d1 date, support uuid, category public.shift_category, title text,
               needed smallint, participants uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare v_today date;
begin
  select l.organisation_id, l.id, o.timezone into org, loc, tz
    from public.service_locations l join public.organisations o on o.id = l.organisation_id
   where l.id = nullif(p ->> 'location_id', '')::uuid;
  if loc is null or not private.has_permission_at(org, 'shifts.manage', loc) then
    raise exception 'House not found' using errcode = 'P0002';
  end if;
  v_today := (now() at time zone tz)::date;
  emp := nullif(p ->> 'employee_id', '')::uuid;
  if emp is not null then
    if not exists (select 1 from public.employees e where e.id = emp and e.organisation_id = org and e.status <> 'inactive') then
      raise exception 'Choose an active employee' using errcode = 'P0002';
    end if;
    if not private.has_permission_at(org, 'shifts.allocate', loc) then
      raise exception 'You do not have permission to allocate workers here' using errcode = '42501';
    end if;
  end if;
  freq := coalesce(nullif(p ->> 'frequency', ''), 'weekly')::public.recurrence_frequency;
  select array_agg(distinct x::smallint order by x::smallint) into days
    from jsonb_array_elements_text(coalesce(p -> 'days', '[]'::jsonb)) x;
  if freq <> 'daily' and days is null then raise exception 'Choose at least one day' using errcode = '22023'; end if;
  days := coalesce(days, '{}');
  st := nullif(p ->> 'start_time', '')::time;
  et := nullif(p ->> 'end_time', '')::time;
  if st is null or et is null then raise exception 'Enter the start and finish times' using errcode = '22023'; end if;
  if st = et then raise exception 'Start and finish times must differ' using errcode = '22023'; end if;
  d0 := nullif(p ->> 'starts_on', '')::date;
  d1 := nullif(p ->> 'ends_on', '')::date;
  if d0 is null or d1 is null then
    raise exception 'Choose the first and last dates. Rosters always have an end date' using errcode = '22023';
  end if;
  if d0 < v_today then raise exception 'The first date cannot be in the past' using errcode = '22023'; end if;
  if d1 < d0 then raise exception 'The last date must be on or after the first' using errcode = '22023'; end if;
  if d1 - d0 > 366 then raise exception 'A roster can cover at most one year at a time' using errcode = '22023'; end if;
  support := nullif(p ->> 'support_type_id', '')::uuid;
  if support is not null then
    select s.category into category from public.support_types s where s.id = support and s.organisation_id = org;
    if category is null then raise exception 'Choose a support type' using errcode = 'P0002'; end if;
  else
    select s.id, s.category into support, category from public.support_types s
     where s.organisation_id = org and s.active order by s.sort_order limit 1;
    category := coalesce(category, 'other');
  end if;
  title := coalesce(nullif(btrim(coalesce(p ->> 'title', '')), ''),
                    (select l.name from public.service_locations l where l.id = loc) || ' shift');
  needed := coalesce((p ->> 'required_workers')::smallint, 1);
  if needed < 1 or needed > 20 then raise exception 'Workers needed must be between 1 and 20' using errcode = '22023'; end if;
  select coalesce(array_agg(x::uuid), '{}') into participants
    from jsonb_array_elements_text(coalesce(p -> 'participant_ids', '[]'::jsonb)) x;
  if exists (select 1 from unnest(participants) pid
             where pid not in (select id from public.participants where organisation_id = org and archived_at is null)) then
    raise exception 'One or more participants are archived or not found' using errcode = 'P0002';
  end if;
  return next;
end $$;

-- ---------------------------------------------------------------------------
-- Preview (no writes)
-- ---------------------------------------------------------------------------
create or replace function public.preview_house_pattern(p jsonb)
returns table (on_date date, starts_at timestamptz, ends_at timestamptz, conflicts jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare c record; d date;
begin
  select * into c from private.check_house_pattern(p);
  for d in select private.pattern_dates(c.d0, c.d1, c.freq, c.days, c.d0) loop
    on_date := d;
    starts_at := (d + c.st) at time zone c.tz;
    ends_at := (d + c.et + case when c.et <= c.st then interval '1 day' else interval '0' end) at time zone c.tz;
    conflicts := case when c.emp is null then '[]'::jsonb
                      else private.worker_conflicts(c.org, c.emp, starts_at, ends_at, c.support, null) end;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Create shifts for a pattern between two dates (shared by publish and extend)
-- ---------------------------------------------------------------------------
create or replace function private.generate_pattern_shifts(r public.shift_recurrences, p_from date, p_until date, p_override text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tz text;
  v_cat public.shift_category;
  v_id uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_conf jsonb;
  v_created int := 0;
  v_assigned int := 0;
  v_open date[] := '{}';
  v_first uuid;
  v_can_override boolean := private.has_permission_at(r.organisation_id, 'shifts.override_conflicts', r.location_id);
  v_reason text := nullif(btrim(coalesce(p_override, '')), '');
  d date;
begin
  select timezone into v_tz from public.organisations where id = r.organisation_id;
  select category into v_cat from public.support_types where id = r.support_type_id;
  if v_reason is not null and char_length(v_reason) < 5 then
    raise exception 'Override reason is too short' using errcode = '22023';
  end if;
  if v_reason is not null and not v_can_override then
    raise exception 'OVERRIDE_NOT_PERMITTED' using errcode = '42501';
  end if;

  for d in select private.pattern_dates(p_from, p_until, r.frequency, r.by_weekday, r.starts_on) loop
    v_start := (d + r.start_time) at time zone v_tz;
    v_end := (d + r.end_time + case when r.end_time <= r.start_time then interval '1 day' else interval '0' end) at time zone v_tz;
    insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, required_workers, recurrence_id,
                               created_by, updated_by, support_type_id, service_location_id, contact_user_id)
    values (r.organisation_id, r.title, coalesce(v_cat, 'other'), 'open', v_start, v_end, r.required_workers, r.id,
            (select auth.uid()), (select auth.uid()), r.support_type_id, r.location_id, (select auth.uid()))
    returning id into v_id;
    v_first := coalesce(v_first, v_id);
    v_created := v_created + 1;
    insert into public.shift_participants (organisation_id, shift_id, participant_id)
    select r.organisation_id, v_id, x from unnest(r.participant_ids) x;

    if r.employee_id is not null then
      v_conf := private.worker_conflicts(r.organisation_id, r.employee_id, v_start, v_end, r.support_type_id, v_id);
      if jsonb_array_length(v_conf) = 0 or v_reason is not null then
        insert into public.shift_assignments (organisation_id, shift_id, employee_id, status, conflicts, override_reason,
                                              overridden_by, created_by)
        values (r.organisation_id, v_id, r.employee_id, 'assigned',
                case when jsonb_array_length(v_conf) > 0 then v_conf end,
                case when jsonb_array_length(v_conf) > 0 then v_reason end,
                case when jsonb_array_length(v_conf) > 0 then (select auth.uid()) end,
                (select auth.uid()));
        v_assigned := v_assigned + 1;
      else
        v_open := v_open || d;   -- conflict: shift stays open and shows as unfilled
      end if;
    end if;
  end loop;
  return jsonb_build_object('created', v_created, 'assigned', v_assigned, 'left_open', to_jsonb(v_open), 'first_shift_id', v_first);
end $$;

-- One notification for a batch of roster changes to a worker.
create or replace function private.notify_roster_batch(p_org uuid, p_employee uuid, p_type public.notification_type, p_title text, p_body text, p_shift uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('app.quiet_notifications', '', true);
  perform private.notify(p_org, (select user_id from public.employees where id = p_employee), p_type, p_title, p_body, 'shift', p_shift);
end $$;

-- ---------------------------------------------------------------------------
-- Publish
-- ---------------------------------------------------------------------------
create or replace function public.publish_house_pattern(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; r public.shift_recurrences; v_res jsonb; v_house text;
begin
  select * into c from private.check_house_pattern(p);
  if not exists (select 1 from private.pattern_dates(c.d0, c.d1, c.freq, c.days, c.d0)) then
    raise exception 'These settings produce no shifts' using errcode = '22023';
  end if;
  insert into public.shift_recurrences (organisation_id, frequency, by_weekday, starts_on, ends_on, created_by,
    location_id, employee_id, title, support_type_id, start_time, end_time, required_workers, participant_ids)
  values (c.org, c.freq, case when c.freq = 'daily' then '{}' else c.days end, c.d0, c.d1, (select auth.uid()),
    c.loc, c.emp, c.title, c.support, c.st, c.et, c.needed, c.participants)
  returning * into r;

  perform set_config('app.audit_reason', 'House roster published', true);
  perform set_config('app.quiet_notifications', 'on', true);
  v_res := private.generate_pattern_shifts(r, c.d0, c.d1, p ->> 'override_reason');
  select name into v_house from public.service_locations where id = c.loc;
  if c.emp is not null and (v_res ->> 'assigned')::int > 0 then
    perform private.notify_roster_batch(c.org, c.emp, 'shift_assigned', 'You have been rostered at ' || v_house,
      (v_res ->> 'assigned') || ' shifts, ' || to_char(c.d0, 'DD/MM/YYYY') || ' to ' || to_char(c.d1, 'DD/MM/YYYY')
        || ', ' || to_char(c.st, 'HH24:MI') || '–' || to_char(c.et, 'HH24:MI'),
      (v_res ->> 'first_shift_id')::uuid);
  end if;
  perform set_config('app.quiet_notifications', '', true);
  return v_res || jsonb_build_object('recurrence_id', r.id);
end $$;

-- ---------------------------------------------------------------------------
-- Extend to a later end date
-- ---------------------------------------------------------------------------
create or replace function public.extend_house_pattern(p_recurrence uuid, p_until date, p_override_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.shift_recurrences; v_res jsonb; v_from date; v_today date; v_house text;
begin
  select * into r from public.shift_recurrences where id = p_recurrence for update;
  if not found or r.location_id is null or not private.has_permission_at(r.organisation_id, 'shifts.manage', r.location_id) then
    raise exception 'Roster pattern not found' using errcode = 'P0002';
  end if;
  if r.employee_id is not null and not private.has_permission_at(r.organisation_id, 'shifts.allocate', r.location_id) then
    raise exception 'You do not have permission to allocate workers here' using errcode = '42501';
  end if;
  if r.ended_at is not null then raise exception 'This pattern has ended' using errcode = 'P0001'; end if;
  select (now() at time zone timezone)::date into v_today from public.organisations where id = r.organisation_id;
  if p_until is null or p_until <= r.ends_on then
    raise exception 'Choose a date after the current last date' using errcode = '22023';
  end if;
  -- Still bounded: at most a year beyond today or the pattern's start, whichever is later.
  if p_until - greatest(v_today, r.starts_on) > 366 then
    raise exception 'A roster can reach at most one year ahead' using errcode = '22023';
  end if;
  v_from := greatest(r.ends_on + 1, v_today);
  update public.shift_recurrences set ends_on = p_until where id = r.id returning * into r;
  perform set_config('app.audit_reason', 'House roster extended', true);
  perform set_config('app.quiet_notifications', 'on', true);
  v_res := private.generate_pattern_shifts(r, v_from, p_until, p_override_reason);
  select name into v_house from public.service_locations where id = r.location_id;
  if r.employee_id is not null and (v_res ->> 'assigned')::int > 0 then
    perform private.notify_roster_batch(r.organisation_id, r.employee_id, 'shift_assigned', 'More shifts at ' || v_house,
      (v_res ->> 'assigned') || ' shifts added, up to ' || to_char(p_until, 'DD/MM/YYYY'), (v_res ->> 'first_shift_id')::uuid);
  end if;
  perform set_config('app.quiet_notifications', '', true);
  return v_res;
end $$;

-- ---------------------------------------------------------------------------
-- Change this and future shifts, or the whole pattern
-- ---------------------------------------------------------------------------
-- p keys (each optional; only keys present change): start_time, end_time,
-- employee_id (null = leave the shifts open), title, required_workers,
-- override_reason.
-- Shifts that have started, finished or been cancelled are left alone.
create or replace function public.change_house_pattern(p_shift uuid, p_scope text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  r public.shift_recurrences;
  target public.shift_recurrences;
  v_tz text;
  v_from timestamptz;
  v_st time;
  v_et time;
  v_change_worker boolean := p ? 'employee_id';
  v_new_emp uuid := nullif(p ->> 'employee_id', '')::uuid;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_can_override boolean;
  v_changed int := 0;
  v_left_alone int := 0;
  v_open date[] := '{}';
  v_conf jsonb;
  v_first uuid;
  v_house text;
  v_old_emp uuid;
  x record;
  v_day date;
begin
  if p_scope not in ('future', 'all') then raise exception 'Choose what to change' using errcode = '22023'; end if;
  select * into s from public.shifts where id = p_shift;
  if not found or s.recurrence_id is null then raise exception 'Shift not found' using errcode = 'P0002'; end if;
  select * into r from public.shift_recurrences where id = s.recurrence_id for update;
  if r.location_id is null or not private.has_permission_at(r.organisation_id, 'shifts.manage', r.location_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if v_change_worker and not private.has_permission_at(r.organisation_id, 'shifts.allocate', r.location_id) then
    raise exception 'You do not have permission to allocate workers here' using errcode = '42501';
  end if;
  if v_new_emp is not null and not exists (select 1 from public.employees where id = v_new_emp and organisation_id = r.organisation_id and status <> 'inactive') then
    raise exception 'Choose an active employee' using errcode = 'P0002';
  end if;
  v_can_override := private.has_permission_at(r.organisation_id, 'shifts.override_conflicts', r.location_id);
  if v_reason is not null and not v_can_override then raise exception 'OVERRIDE_NOT_PERMITTED' using errcode = '42501'; end if;
  if v_reason is not null and char_length(v_reason) < 5 then raise exception 'Override reason is too short' using errcode = '22023'; end if;
  select timezone into v_tz from public.organisations where id = r.organisation_id;
  v_st := coalesce(nullif(p ->> 'start_time', '')::time, r.start_time);
  v_et := coalesce(nullif(p ->> 'end_time', '')::time, r.end_time);
  if v_st = v_et then raise exception 'Start and finish times must differ' using errcode = '22023'; end if;
  if p ? 'required_workers' and ((p ->> 'required_workers')::int not between 1 and 20) then
    raise exception 'Workers needed must be between 1 and 20' using errcode = '22023';
  end if;
  v_old_emp := r.employee_id;
  v_from := case when p_scope = 'future' then s.starts_at else '-infinity'::timestamptz end;

  -- The pattern record follows the change. "This and future" splits it so the
  -- earlier part keeps its original template.
  if p_scope = 'future' and (s.starts_at at time zone v_tz)::date > r.starts_on then
    insert into public.shift_recurrences (organisation_id, frequency, by_weekday, starts_on, ends_on, created_by,
      location_id, employee_id, title, support_type_id, start_time, end_time, required_workers, participant_ids)
    values (r.organisation_id, r.frequency, r.by_weekday, (s.starts_at at time zone v_tz)::date, r.ends_on, (select auth.uid()),
      r.location_id, case when v_change_worker then v_new_emp else r.employee_id end,
      coalesce(nullif(btrim(coalesce(p ->> 'title', '')), ''), r.title), r.support_type_id, v_st, v_et,
      coalesce((p ->> 'required_workers')::smallint, r.required_workers), r.participant_ids)
    returning * into target;
    update public.shift_recurrences set ends_on = (s.starts_at at time zone v_tz)::date - 1 where id = r.id;
  else
    update public.shift_recurrences set
      employee_id = case when v_change_worker then v_new_emp else employee_id end,
      title = coalesce(nullif(btrim(coalesce(p ->> 'title', '')), ''), title),
      start_time = v_st, end_time = v_et,
      required_workers = coalesce((p ->> 'required_workers')::smallint, required_workers)
    where id = r.id returning * into target;
  end if;

  perform set_config('app.audit_reason', case when p_scope = 'future' then 'House roster: this and future shifts changed'
                                              else 'House roster: whole pattern changed' end, true);
  perform set_config('app.quiet_notifications', 'on', true);
  perform set_config('app.conflict_override_reason', coalesce(v_reason, ''), true);

  -- Shifts in scope that have started, finished or been cancelled stay as they are.
  select count(*) into v_left_alone from public.shifts x2
   where x2.recurrence_id = r.id and x2.starts_at >= v_from
     and (x2.status in ('in_progress', 'completed', 'cancelled') or x2.starts_at <= now());

  for x in
    select * from public.shifts x1
    where x1.recurrence_id = r.id and x1.starts_at >= v_from
      and x1.status not in ('in_progress', 'completed', 'cancelled') and x1.starts_at > now()
    order by x1.starts_at
    for update
  loop
    v_day := (x.starts_at at time zone v_tz)::date;
    v_first := coalesce(v_first, x.id);
    -- Replace the pattern's worker first, so their old times don't conflict.
    if v_change_worker and v_old_emp is not null then
      update public.shift_assignments set status = 'cancelled'
       where shift_id = x.id and employee_id = v_old_emp and status in ('offered', 'assigned', 'accepted');
    end if;
    update public.shifts set
      starts_at = (v_day + v_st) at time zone v_tz,
      ends_at = (v_day + v_et + case when v_et <= v_st then interval '1 day' else interval '0' end) at time zone v_tz,
      title = coalesce(nullif(btrim(coalesce(p ->> 'title', '')), ''), title),
      required_workers = coalesce((p ->> 'required_workers')::smallint, required_workers),
      recurrence_id = target.id,
      updated_by = (select auth.uid())
    where id = x.id;
    if v_change_worker and v_new_emp is not null
       and not exists (select 1 from public.shift_assignments where shift_id = x.id and employee_id = v_new_emp
                       and status in ('offered', 'assigned', 'accepted')) then
      select starts_at, ends_at into x.starts_at, x.ends_at from public.shifts where id = x.id;
      v_conf := private.worker_conflicts(r.organisation_id, v_new_emp, x.starts_at, x.ends_at, x.support_type_id, x.id);
      if jsonb_array_length(v_conf) = 0 or v_reason is not null then
        insert into public.shift_assignments as a (organisation_id, shift_id, employee_id, status, conflicts, override_reason, overridden_by, created_by)
        values (r.organisation_id, x.id, v_new_emp, 'assigned',
                case when jsonb_array_length(v_conf) > 0 then v_conf end,
                case when jsonb_array_length(v_conf) > 0 then v_reason end,
                case when jsonb_array_length(v_conf) > 0 then (select auth.uid()) end, (select auth.uid()))
        on conflict (shift_id, employee_id) do update
          set status = 'assigned', offered_at = null, responded_at = null, decline_reason = null,
              conflicts = excluded.conflicts, override_reason = excluded.override_reason,
              overridden_by = excluded.overridden_by, created_by = excluded.created_by;
      else
        v_open := v_open || v_day;
      end if;
    end if;
    v_changed := v_changed + 1;
  end loop;
  perform set_config('app.conflict_override_reason', '', true);

  -- One message per affected worker.
  select name into v_house from public.service_locations where id = r.location_id;
  if v_changed > 0 then
    if v_change_worker and v_old_emp is not null and v_old_emp is distinct from v_new_emp then
      perform private.notify_roster_batch(r.organisation_id, v_old_emp, 'shift_changed', 'Your roster at ' || v_house || ' changed',
        'You have been taken off ' || v_changed || ' upcoming shifts', v_first);
    end if;
    if v_change_worker and v_new_emp is not null and v_new_emp is distinct from v_old_emp then
      perform private.notify_roster_batch(r.organisation_id, v_new_emp, 'shift_assigned', 'You have been rostered at ' || v_house,
        (v_changed - coalesce(array_length(v_open, 1), 0)) || ' shifts, ' || to_char(v_st, 'HH24:MI') || '–' || to_char(v_et, 'HH24:MI'), v_first);
    end if;
    -- Everyone else still on those shifts hears about time or detail changes.
    for x in
      select distinct a.employee_id from public.shift_assignments a join public.shifts sh on sh.id = a.shift_id
      where sh.recurrence_id = target.id and sh.starts_at > now() and a.status in ('offered', 'assigned', 'accepted')
        and a.employee_id is distinct from v_new_emp
    loop
      if (v_st, v_et) is distinct from (r.start_time, r.end_time) or p ? 'title' then
        perform private.notify_roster_batch(r.organisation_id, x.employee_id, 'shift_changed', 'Your shifts at ' || v_house || ' changed',
          'Now ' || to_char(v_st, 'HH24:MI') || '–' || to_char(v_et, 'HH24:MI'), v_first);
      end if;
    end loop;
  end if;
  perform set_config('app.quiet_notifications', '', true);
  return jsonb_build_object('changed', v_changed, 'left_alone', v_left_alone, 'left_open', to_jsonb(v_open), 'recurrence_id', target.id);
end $$;

-- ---------------------------------------------------------------------------
-- End a pattern: cancel its shifts after a date
-- ---------------------------------------------------------------------------
create or replace function public.end_house_pattern(p_recurrence uuid, p_last_date date, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r public.shift_recurrences;
  v_tz text;
  v_ids uuid[];
  v_workers uuid[];
  v_house text;
  v_emp uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into r from public.shift_recurrences where id = p_recurrence for update;
  if not found or r.location_id is null or not private.has_permission_at(r.organisation_id, 'shifts.manage', r.location_id) then
    raise exception 'Roster pattern not found' using errcode = 'P0002';
  end if;
  if char_length(v_reason) < 5 then raise exception 'Give a reason (at least 5 characters)' using errcode = '22023'; end if;
  if p_last_date is null then raise exception 'Choose the last date' using errcode = '22023'; end if;
  select timezone into v_tz from public.organisations where id = r.organisation_id;
  -- Shifts after the last date that haven't started; past and finished ones stay.
  select coalesce(array_agg(sh.id), '{}') into v_ids from public.shifts sh
   where sh.recurrence_id = r.id and (sh.starts_at at time zone v_tz)::date > p_last_date
     and sh.status not in ('in_progress', 'completed', 'cancelled') and sh.starts_at > now();
  select coalesce(array_agg(distinct a.employee_id), '{}') into v_workers from public.shift_assignments a
   where a.shift_id = any (v_ids) and a.status in ('offered', 'assigned', 'accepted');

  perform set_config('app.audit_reason', 'House roster ended: ' || v_reason, true);
  perform set_config('app.quiet_notifications', 'on', true);
  update public.shifts set status = 'cancelled', cancelled_at = now(), cancelled_reason = v_reason, updated_by = (select auth.uid())
   where id = any (v_ids);
  update public.shift_assignments set status = 'cancelled'
   where shift_id = any (v_ids) and status in ('offered', 'assigned', 'accepted');
  update public.shift_recurrences
     set ends_on = greatest(least(ends_on, p_last_date), starts_on), ended_at = now(), ended_reason = v_reason
   where id = r.id;
  select name into v_house from public.service_locations where id = r.location_id;
  if cardinality(v_ids) > 0 then
    foreach v_emp in array v_workers loop
      perform private.notify_roster_batch(r.organisation_id, v_emp, 'shift_cancelled', 'Shifts at ' || v_house || ' cancelled',
        cardinality(v_ids) || ' upcoming shifts after ' || to_char(p_last_date, 'DD/MM/YYYY') || ' · ' || v_reason, null);
    end loop;
  end if;
  perform set_config('app.quiet_notifications', '', true);
  return cardinality(v_ids);
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.preview_house_pattern(jsonb) from public, anon;
revoke all on function public.publish_house_pattern(jsonb) from public, anon;
revoke all on function public.extend_house_pattern(uuid, date, text) from public, anon;
revoke all on function public.change_house_pattern(uuid, text, jsonb) from public, anon;
revoke all on function public.end_house_pattern(uuid, date, text) from public, anon;
grant execute on function public.preview_house_pattern(jsonb) to authenticated;
grant execute on function public.publish_house_pattern(jsonb) to authenticated;
grant execute on function public.extend_house_pattern(uuid, date, text) to authenticated;
grant execute on function public.change_house_pattern(uuid, text, jsonb) to authenticated;
grant execute on function public.end_house_pattern(uuid, date, text) to authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
revoke all on function private.send_document_reminders() from authenticated;
revoke all on function private.generate_pattern_shifts(public.shift_recurrences, date, date, text) from authenticated;
revoke all on function private.notify_roster_batch(uuid, uuid, public.notification_type, text, text, uuid) from authenticated;
