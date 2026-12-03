-- CareRoster Phase 1 — 0005: server-side operations (RPC)
--
-- These functions are the ONLY way to: create an organisation, allocate a
-- worker to a shift, respond to an offer, and cancel a shift. Each checks
-- the caller's role itself, so they are safe to expose to authenticated
-- users. All are SECURITY DEFINER with an empty search_path.

-- ---------------------------------------------------------------------------
-- Organisation onboarding
-- ---------------------------------------------------------------------------
create or replace function public.create_organisation(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  insert into public.organisations (
    legal_name, trading_name, abn, business_email, phone,
    address_line1, address_line2, suburb, state, postcode, timezone,
    primary_admin_id, created_by
  ) values (
    p ->> 'legal_name', nullif(p ->> 'trading_name', ''), regexp_replace(coalesce(p ->> 'abn', ''), '\s', '', 'g'),
    p ->> 'business_email', p ->> 'phone',
    p ->> 'address_line1', nullif(p ->> 'address_line2', ''), p ->> 'suburb', p ->> 'state', p ->> 'postcode',
    coalesce(nullif(p ->> 'timezone', ''), 'Australia/Sydney'),
    v_uid, v_uid
  ) returning id into v_org;

  insert into public.organisation_memberships (organisation_id, user_id, role, status)
  values (v_org, v_uid, 'administrator', 'active');

  update public.user_profiles set last_active_organisation_id = v_org where id = v_uid;
  return v_org;
end $$;

-- ---------------------------------------------------------------------------
-- Conflict detection
-- Returns a JSON array of {code, message, shift_id?}. Empty array = clear.
--   overlapping_shift       worker already holds a live assignment that overlaps
--   multiple_participants   ...and that overlapping shift is with different participant(s)
--   outside_availability    shift is not inside the worker's recorded weekly availability
--   no_availability         worker has no weekly availability recorded
--   unavailable             overlaps approved unavailability / leave
--   leave_pending           overlaps a pending leave request
--   screening_not_cleared   NDIS Worker Screening Check is not cleared or has expired
--   worker_inactive         employee is not active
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

-- ---------------------------------------------------------------------------
-- Allocate a worker (offer or direct assignment)
-- Raises SCHEDULING_CONFLICT (with the conflicts in DETAIL) unless an
-- administrator supplies an override reason.
-- ---------------------------------------------------------------------------
create or replace function public.assign_worker(
  p_shift uuid, p_employee uuid, p_mode text default 'offer', p_override_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  v_conflicts jsonb;
  v_status public.assignment_status;
  v_id uuid;
  v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.is_manager(s.organisation_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled','completed') then
    raise exception 'Cannot allocate workers to a % shift', s.status using errcode = 'P0001';
  end if;
  if p_mode not in ('offer','assign') then
    raise exception 'Invalid mode' using errcode = '22023';
  end if;

  v_conflicts := public.get_shift_conflicts(p_shift, p_employee);

  if jsonb_array_length(v_conflicts) > 0 then
    if v_reason is null then
      raise exception 'SCHEDULING_CONFLICT' using errcode = 'P0001', detail = v_conflicts::text;
    end if;
    if not private.is_admin(s.organisation_id) then
      raise exception 'OVERRIDE_NOT_PERMITTED' using errcode = '42501';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'Override reason is too short' using errcode = '22023';
    end if;
    perform set_config('app.audit_reason', 'Conflict override: ' || v_reason, true);
  else
    v_conflicts := null;
    v_reason := null;
  end if;

  v_status := case when p_mode = 'offer' then 'offered' else 'assigned' end;

  insert into public.shift_assignments as a (
    organisation_id, shift_id, employee_id, status, offered_at, conflicts, override_reason, overridden_by, created_by)
  values (
    s.organisation_id, p_shift, p_employee, v_status,
    case when v_status = 'offered' then now() end,
    v_conflicts, v_reason, case when v_reason is not null then (select auth.uid()) end, (select auth.uid()))
  on conflict (shift_id, employee_id) do update
    set status = excluded.status, offered_at = excluded.offered_at, responded_at = null, decline_reason = null,
        conflicts = excluded.conflicts, override_reason = excluded.override_reason,
        overridden_by = excluded.overridden_by, created_by = excluded.created_by
    where a.status in ('declined','cancelled')
  returning a.id into v_id;

  if v_id is null then
    raise exception 'Worker is already allocated to this shift' using errcode = '23505';
  end if;

  return jsonb_build_object('assignment_id', v_id, 'overridden_conflicts', coalesce(v_conflicts, '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Support worker accepts or declines their own offer/assignment
-- ---------------------------------------------------------------------------
create or replace function public.respond_to_shift_offer(p_assignment uuid, p_accept boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
begin
  select sa.* into a from public.shift_assignments sa
  join public.employees e on e.id = sa.employee_id
  where sa.id = p_assignment and e.user_id = (select auth.uid())
    and private.is_member(sa.organisation_id)
  for update of sa;
  if not found then
    raise exception 'Shift offer not found' using errcode = 'P0002';
  end if;
  if a.status not in ('offered','assigned') then
    raise exception 'This shift can no longer be responded to' using errcode = 'P0001';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled','completed') or s.ends_at < now() then
    raise exception 'This shift can no longer be responded to' using errcode = 'P0001';
  end if;

  if p_accept and exists (
    select 1 from public.shift_assignments o join public.shifts os on os.id = o.shift_id
    where o.employee_id = a.employee_id and o.id <> a.id and o.status in ('assigned','accepted')
      and os.status <> 'cancelled' and os.starts_at < s.ends_at and os.ends_at > s.starts_at
  ) then
    raise exception 'You already have a shift at this time' using errcode = 'P0001';
  end if;

  update public.shift_assignments
     set status = case when p_accept then 'accepted'::public.assignment_status else 'declined' end,
         responded_at = now(),
         decline_reason = case when p_accept then null else nullif(btrim(coalesce(p_reason,'')), '') end
   where id = p_assignment;
end $$;

-- ---------------------------------------------------------------------------
-- Cancel a shift (published shifts are never hard-deleted)
-- ---------------------------------------------------------------------------
create or replace function public.cancel_shift(p_shift uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.is_manager(s.organisation_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled','completed') then
    raise exception 'Shift is already %', s.status using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_reason,'')), '') is null then
    raise exception 'A cancellation reason is required' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', p_reason, true);
  update public.shifts set status = 'cancelled', cancelled_at = now(), cancelled_reason = p_reason,
                           updated_by = (select auth.uid())
   where id = p_shift;
  update public.shift_assignments set status = 'cancelled'
   where shift_id = p_shift and status in ('offered','assigned','accepted');
end $$;

-- ---------------------------------------------------------------------------
-- Function privileges: authenticated users only.
-- ---------------------------------------------------------------------------
revoke all on function public.create_organisation(jsonb) from public, anon;
revoke all on function public.get_shift_conflicts(uuid, uuid) from public, anon;
revoke all on function public.assign_worker(uuid, uuid, text, text) from public, anon;
revoke all on function public.respond_to_shift_offer(uuid, boolean, text) from public, anon;
revoke all on function public.cancel_shift(uuid, text) from public, anon;
grant execute on function public.create_organisation(jsonb) to authenticated;
grant execute on function public.get_shift_conflicts(uuid, uuid) to authenticated;
grant execute on function public.assign_worker(uuid, uuid, text, text) to authenticated;
grant execute on function public.respond_to_shift_offer(uuid, boolean, text) to authenticated;
grant execute on function public.cancel_shift(uuid, text) to authenticated;
