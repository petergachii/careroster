-- 1.2.9 (part 2): an organisation can require a progress note before a worker
-- clocks out. Checked in the database (clock_out), so it applies to the web app
-- and the CareRoster Worker mobile app alike.
--
--  * organisations.require_note_before_clock_out (default off: no change for
--    existing organisations until an administrator turns it on).
--  * clock_out refuses with NOTE_REQUIRED (detail = participant ids still without
--    a submitted note) unless a coordinator has approved an exception.
--  * Exceptions use the existing attendance exception record (audited), with
--    explicit approval columns, so "resolved" is never mistaken for "approved".
--  * my_clock_out_requirements() lets an app show the state before clocking out.
-- Additive only: one column on organisations, two on attendance_exceptions,
-- new functions, and clock_out replaced with the same behaviour plus the check.

alter table public.organisations
  add column if not exists require_note_before_clock_out boolean not null default false;

alter table public.attendance_exceptions
  add column if not exists override_approved_at timestamptz,
  add column if not exists override_approved_by uuid references auth.users(id) on delete set null,
  add constraint attendance_exceptions_override_kind
    check (override_approved_at is null or kind = 'missing_progress_note');

-- The shift timeline records the approval. Same list as 0013 plus one value.
alter table public.shift_events drop constraint if exists shift_events_event_check;
alter table public.shift_events add constraint shift_events_event_check check (event in (
  'created', 'published', 'edited', 'rescheduled', 'cancelled',
  'offered', 'assigned', 'accepted', 'declined', 'allocation_removed',
  'clocked_in', 'clocked_out', 'started', 'completed',
  'attendance_corrected', 'exception_recorded',
  'note_submitted', 'note_returned', 'note_approved', 'handover_created',
  'timesheet_approved', 'clock_out_note_exception_approved'));

-- Participants on the allocation's shift who still have no submitted note from
-- this worker. A note counts once submitted (submitted, returned or approved).
create or replace function private.clock_out_notes_missing(p_assignment uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(sp.participant_id order by sp.participant_id), '{}')
  from public.shift_assignments a
  join public.shift_participants sp on sp.shift_id = a.shift_id and sp.organisation_id = a.organisation_id
  where a.id = p_assignment
    and not exists (
      select 1 from public.progress_notes n
      where n.assignment_id = a.id and n.participant_id = sp.participant_id and n.status <> 'draft');
$$;

create or replace function private.clock_out_override_approved(p_assignment uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attendance_exceptions x
    where x.assignment_id = p_assignment and x.kind = 'missing_progress_note' and x.override_approved_at is not null);
$$;

-- What the worker's app needs to know before offering clock-out.
create or replace function public.my_clock_out_requirements(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  v_required boolean;
  v_missing uuid[];
  v_exception text := 'none';
begin
  select * into a from public.shift_assignments
   where id = p_assignment and employee_id in (select private.my_employee_ids());
  if not found then raise exception 'Shift not found' using errcode = 'P0002'; end if;
  select require_note_before_clock_out into v_required from public.organisations where id = a.organisation_id;
  v_missing := case when v_required then private.clock_out_notes_missing(a.id) else '{}' end;
  if private.clock_out_override_approved(a.id) then
    v_exception := 'approved';
  elsif exists (select 1 from public.attendance_exceptions x
                where x.assignment_id = a.id and x.kind = 'missing_progress_note' and x.status = 'open') then
    v_exception := 'pending';
  end if;
  return jsonb_build_object(
    'note_required', coalesce(v_required, false),
    'missing_participant_ids', to_jsonb(v_missing),
    'exception', v_exception,
    'can_clock_out', not coalesce(v_required, false) or cardinality(v_missing) = 0 or v_exception = 'approved');
end $$;

-- Worker asks to clock out without the note (for example, a crisis left no time
-- to write it). Coordinators are notified; nothing changes until one approves.
create or replace function public.request_clock_out_note_exception(p_assignment uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  v_id uuid;
begin
  a := private.my_assignment_for_update(p_assignment);
  select * into s from public.shifts where id = a.shift_id;
  if not (select require_note_before_clock_out from public.organisations where id = s.organisation_id) then
    raise exception 'Your organisation doesn''t require a note before clock-out' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.shift_attendance where assignment_id = a.id and clock_in_at is not null and clock_out_at is null) then
    raise exception 'You can ask for this only while clocked in' using errcode = 'P0001';
  end if;
  if cardinality(private.clock_out_notes_missing(a.id)) = 0 then
    raise exception 'Your progress notes are already submitted' using errcode = 'P0001';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then
    raise exception 'Say why the note can''t be written now' using errcode = '22023';
  end if;
  select id into v_id from public.attendance_exceptions
   where assignment_id = a.id and kind = 'missing_progress_note' and status = 'open';
  if found then return v_id; end if;
  v_id := private.add_exception(s, a.id, a.employee_id, 'missing_progress_note', left(btrim(p_reason), 1000));
  perform private.notify_shift_managers(s.id, 'attendance_exception', 'Clock-out without a progress note requested', private.shift_label(s.id));
  return v_id;
end $$;

-- A coordinator (anyone who can manage the shift) approves it. Recorded on the
-- exception (audited) and in the shift timeline; the exception is resolved.
create or replace function public.approve_clock_out_note_exception(p_exception uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.attendance_exceptions;
begin
  select * into x from public.attendance_exceptions where id = p_exception for update;
  if not found or not private.can_manage(x.organisation_id) then
    raise exception 'Exception not found' using errcode = 'P0002';
  end if;
  if x.kind <> 'missing_progress_note' then
    raise exception 'Only a clock-out without a note can be approved this way' using errcode = 'P0001';
  end if;
  if x.override_approved_at is not null then return; end if;
  if coalesce(char_length(btrim(p_note)), 0) < 3 then
    raise exception 'Add a short note about the approval' using errcode = '22023';
  end if;
  update public.attendance_exceptions
     set override_approved_at = now(), override_approved_by = (select auth.uid()),
         status = 'resolved', resolved_at = coalesce(resolved_at, now()), resolved_by = coalesce(resolved_by, (select auth.uid())),
         resolution = left('Clock-out without a note approved: ' || btrim(p_note), 1000)
   where id = x.id;
  perform private.log_shift_event(x.organisation_id, x.shift_id, 'clock_out_note_exception_approved', x.employee_id,
    jsonb_build_object('exception', x.id));
end $$;

create or replace function public.set_clock_out_note_required(p_org uuid, p_required boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_org) then raise exception 'Only administrators can change this' using errcode = '42501'; end if;
  update public.organisations set require_note_before_clock_out = coalesce(p_required, false) where id = p_org;
end $$;

-- clock_out: unchanged from 0015 except the NOTE_REQUIRED check.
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
  v_missing uuid[];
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

  -- Progress note required before clock-out (organisation setting).
  if (select require_note_before_clock_out from public.organisations where id = s.organisation_id) then
    v_missing := private.clock_out_notes_missing(a.id);
    if cardinality(v_missing) > 0 and not private.clock_out_override_approved(a.id) then
      raise exception 'NOTE_REQUIRED' using errcode = 'P0001', detail = array_to_string(v_missing, ',');
    end if;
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

revoke all on function private.clock_out_notes_missing(uuid) from public;
revoke all on function private.clock_out_override_approved(uuid) from public;
revoke all on function public.my_clock_out_requirements(uuid) from public, anon;
revoke all on function public.request_clock_out_note_exception(uuid, text) from public, anon;
revoke all on function public.approve_clock_out_note_exception(uuid, text) from public, anon;
revoke all on function public.set_clock_out_note_required(uuid, boolean) from public, anon;
grant execute on function public.my_clock_out_requirements(uuid) to authenticated;
grant execute on function public.request_clock_out_note_exception(uuid, text) to authenticated;
grant execute on function public.approve_clock_out_note_exception(uuid, text) to authenticated;
grant execute on function public.set_clock_out_note_required(uuid, boolean) to authenticated;
