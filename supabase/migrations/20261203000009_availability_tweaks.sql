-- CareRoster Phase 1 Stage 3 — 0009: availability and publishing tweaks

-- Workers may remove their own "unavailable" dates (auto-approved) as well as
-- their own pending leave requests. Approved or rejected leave is kept.
drop policy eu_delete on public.employee_unavailability;
create policy eu_delete on public.employee_unavailability for delete to authenticated
  using (
    private.is_manager(organisation_id)
    or (employee_id = private.current_employee_id(organisation_id) and (status = 'pending' or kind = 'unavailable'))
  );

-- Drafts are private to managers: workers can't be allocated (and notified)
-- until the shift is published. Same function as 0005 plus the draft check.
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
  if s.status = 'draft' then
    raise exception 'Publish this shift before allocating workers' using errcode = 'P0001';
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

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
