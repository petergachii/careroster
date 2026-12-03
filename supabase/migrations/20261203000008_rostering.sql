-- CareRoster Phase 1 Stage 3 — 0008: rostering operations
--
--  * save_shift: create (optionally as a recurring series) or update a shift,
--    its participants and internal notes in one transaction. Times are given
--    as LOCAL wall-clock values and converted using the organisation's time
--    zone, so daylight-saving changes are handled by Postgres.
--  * A guard trigger re-runs conflict detection whenever a shift with
--    allocated workers moves, however the update arrives (form, calendar
--    drag-and-drop or a direct API call). Conflicts that an administrator
--    already overrode for that assignment don't block again.
--  * remove_assignment, suggest_workers, publish handled here.

-- ---------------------------------------------------------------------------
-- Guard: moving a staffed shift must not create new, un-overridden conflicts
-- ---------------------------------------------------------------------------
create or replace function private.guard_shift_reschedule()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a record;
  v_conflicts jsonb;
  v_new jsonb := '[]'::jsonb;
  v_reason text := nullif(current_setting('app.conflict_override_reason', true), '');
begin
  if (new.starts_at, new.ends_at) is not distinct from (old.starts_at, old.ends_at) or new.status = 'cancelled' then
    return null;
  end if;

  for a in
    select sa.id, sa.employee_id, coalesce(sa.conflicts, '[]'::jsonb) as overridden
    from public.shift_assignments sa
    where sa.shift_id = new.id and sa.status in ('offered','assigned','accepted')
  loop
    v_conflicts := public.get_shift_conflicts(new.id, a.employee_id);
    -- keep only conflict codes that were not already overridden for this assignment
    select coalesce(jsonb_agg(c), '[]'::jsonb) into v_conflicts
    from jsonb_array_elements(v_conflicts) c
    where not exists (select 1 from jsonb_array_elements(a.overridden) o where o ->> 'code' = c ->> 'code');

    if jsonb_array_length(v_conflicts) > 0 then
      if v_reason is null then
        v_new := v_new || (select jsonb_agg(c || jsonb_build_object('employee_id', a.employee_id)) from jsonb_array_elements(v_conflicts) c);
      elsif not private.is_admin(new.organisation_id) then
        raise exception 'OVERRIDE_NOT_PERMITTED' using errcode = '42501';
      else
        update public.shift_assignments
           set conflicts = coalesce(conflicts, '[]'::jsonb) || v_conflicts,
               override_reason = concat_ws(' | ', override_reason, v_reason),
               overridden_by = (select auth.uid())
         where id = a.id;
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_new) > 0 then
    raise exception 'SCHEDULING_CONFLICT' using errcode = 'P0001', detail = v_new::text;
  end if;
  if v_reason is not null then
    perform set_config('app.audit_reason', 'Conflict override: ' || v_reason, true);
  end if;
  return null;
end $$;

create trigger guard_shift_reschedule after update of starts_at, ends_at on public.shifts
  for each row execute function private.guard_shift_reschedule();

-- ---------------------------------------------------------------------------
-- save_shift
-- p: { id?, title, category, status ('draft'|'open', create only), date (YYYY-MM-DD),
--      start_time ('HH:MM'), end_time ('HH:MM'; <= start means next day),
--      description?, location_name?, address_line1?, suburb?, state?, postcode?,
--      required_workers?, participant_ids: uuid[], internal_notes?, duplicated_from?,
--      override_reason?,
--      recurrence?: { frequency: daily|weekly|fortnightly, by_weekday: int[], until?: date, count?: int } }
-- Returns { shift_ids: uuid[] }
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
      category = (p ->> 'category')::public.shift_category,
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
                               created_by, updated_by)
    values (p_org, p ->> 'title', (p ->> 'category')::public.shift_category, v_status,
            (d + v_start) at time zone v_tz,
            (d + v_end + case when v_end <= v_start then interval '1 day' else interval '0' end) at time zone v_tz,
            nullif(p ->> 'description', ''), nullif(p ->> 'location_name', ''), nullif(p ->> 'address_line1', ''),
            nullif(p ->> 'suburb', ''), nullif(p ->> 'state', ''), nullif(p ->> 'postcode', ''),
            coalesce((p ->> 'required_workers')::smallint, 1), v_rec_id, nullif(p ->> 'duplicated_from', '')::uuid,
            (select auth.uid()), (select auth.uid()))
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

-- Move a shift (calendar drag-and-drop / resize). Local wall-clock times.
create or replace function public.reschedule_shift(p_shift uuid, p_local_start timestamp, p_local_end timestamp, p_override_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.shifts; v_tz text;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.is_manager(s.organisation_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled','completed') then
    raise exception 'A % shift cannot be moved', s.status using errcode = 'P0001';
  end if;
  select timezone into v_tz from public.organisations where id = s.organisation_id;
  perform set_config('app.conflict_override_reason', coalesce(nullif(btrim(p_override_reason), ''), ''), true);
  update public.shifts
     set starts_at = p_local_start at time zone v_tz,
         ends_at = p_local_end at time zone v_tz,
         updated_by = (select auth.uid())
   where id = p_shift;
end $$;

-- Remove a worker from a shift (kept as a cancelled assignment for history).
create or replace function public.remove_assignment(p_assignment uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.shift_assignments;
begin
  select * into a from public.shift_assignments where id = p_assignment for update;
  if not found or not private.is_manager(a.organisation_id) then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if a.status not in ('offered','assigned','accepted') then
    raise exception 'This worker is no longer allocated' using errcode = 'P0001';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Removed from shift'), true);
  update public.shift_assignments set status = 'cancelled' where id = p_assignment;
end $$;

-- Candidate workers for a shift, with conflicts and preference, for the allocation panel.
create or replace function public.suggest_workers(p_shift uuid)
returns table (employee_id uuid, full_name text, job_position text, preferred boolean, has_login boolean,
               allocation_status public.assignment_status, conflicts jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or not private.is_manager(s.organisation_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  return query
    select e.id, e.first_name || ' ' || e.last_name, e.position,
           exists (select 1 from public.participant_preferred_workers pw
                   join public.shift_participants sp on sp.participant_id = pw.participant_id and sp.shift_id = s.id
                   where pw.employee_id = e.id),
           e.user_id is not null,
           (select sa.status from public.shift_assignments sa where sa.shift_id = s.id and sa.employee_id = e.id),
           public.get_shift_conflicts(s.id, e.id)
    from public.employees e
    where e.organisation_id = s.organisation_id and e.status <> 'inactive'
    order by 4 desc, 2;
end $$;

revoke all on function public.save_shift(uuid, jsonb) from public, anon;
revoke all on function public.reschedule_shift(uuid, timestamp, timestamp, text) from public, anon;
revoke all on function public.remove_assignment(uuid, text) from public, anon;
revoke all on function public.suggest_workers(uuid) from public, anon;
grant execute on function public.save_shift(uuid, jsonb) to authenticated;
grant execute on function public.reschedule_shift(uuid, timestamp, timestamp, text) to authenticated;
grant execute on function public.remove_assignment(uuid, text) to authenticated;
grant execute on function public.suggest_workers(uuid) to authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
