-- =============================================================================
-- 1.2.8 — Remove an employee (beyond deactivating)
--
-- Approved behaviour (11 Dec 2026):
--   * Every removal revokes access at once: the person's membership of this
--     organisation is deleted, their link to the employee record is cut, open
--     invitations are revoked, their notifications here are deleted, and if they
--     belong to no other organisation every session is ended.
--   * Future shifts are unassigned (rostering managers are told they need
--     cover); house, location and preferred-worker links, availability and
--     upcoming leave are deleted; staff documents, qualifications and
--     certifications and their files are deleted.
--   * No work history (no past shifts, attendance, notes, checklists or
--     attendance exceptions): the employee record is deleted outright.
--   * Work history: the record is kept as "removed" (read-only, hidden from
--     lists and pickers) with contact details and preferences cleared. Name,
--     address, role and worker-screening details stay, because rosters, case
--     notes and payment records reference this person and registered providers
--     must keep a worker-screening record for 7 years. After that the record is
--     anonymised automatically.
--   * Needs users.manage and a fresh passkey check (once passkeys apply), a
--     reason and the employee's typed full name. You can't remove yourself.
--   * Audit: one entry with the counts and reason. The automatic row-level
--     audit entries made during removal record what changed but not the values,
--     so removal doesn't copy personal details into the (immutable) audit log.
--
-- Files can only be removed through the Storage API, so their paths go into a
-- queue that a users.manage holder may delete from, and the app clears it.
-- =============================================================================

-- 1. Removed state ----------------------------------------------------------
alter table public.employees
  add column removed_at  timestamptz,
  add column removed_by  uuid references auth.users(id) on delete set null,
  add column purge_after date,
  add column purged_at   timestamptz;
create index employees_purge_idx on public.employees (purge_after) where removed_at is not null and purged_at is null;

-- 2. Files waiting to be deleted through the Storage API ---------------------
create table private.storage_purge_queue (
  bucket           text not null,
  name             text not null,
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  reason           text not null,
  queued_at        timestamptz not null default now(),
  primary key (bucket, name)
);
revoke all on table private.storage_purge_queue from public, anon, authenticated;

-- 3. Audit entries made during removal record which fields changed, not values
create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'token_hash' end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'token_hash' end;
  v_changes jsonb;
  v_org uuid;
  v_id uuid;
  v_redact boolean := coalesce(tg_argv[0], '') = 'redact'
                      or coalesce(current_setting('careroster.audit_redact', true), '') = 'on';
begin
  v_org := coalesce(v_new ->> 'organisation_id', v_old ->> 'organisation_id',
                    case when tg_table_name = 'organisations' then coalesce(v_new ->> 'id', v_old ->> 'id') end)::uuid;
  v_id  := coalesce(v_new ->> 'id', v_old ->> 'id',
                    v_new ->> 'participant_id', v_old ->> 'participant_id',
                    v_new ->> 'shift_id', v_old ->> 'shift_id')::uuid;

  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, case when v_redact then null else jsonb_build_object('from', v_old -> k, 'to', v_new -> k) end)
      into v_changes
    from jsonb_object_keys(v_new) k
    where k not in ('updated_at') and (v_new -> k) is distinct from (v_old -> k);
    if v_changes is null then return new; end if;
  elsif v_redact then
    v_changes := null;
  else
    v_changes := coalesce(v_new, v_old) - 'updated_at' - 'created_at';
  end if;

  insert into public.audit_logs (organisation_id, actor_user_id, action, entity_type, entity_id, changes, reason)
  values (v_org, (select auth.uid()), lower(tg_op), tg_table_name, v_id, v_changes,
          nullif(current_setting('app.audit_reason', true), ''));
  return coalesce(new, old);
end $$;

-- 4. A removed record is read-only, and nothing new can be attached to it -----
create or replace function private.employee_removed_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.removed_at is not null
     and coalesce(current_setting('careroster.employee_purge', true), '') <> 'on'
     -- Foreign keys clearing who created or removed it are fine.
     and (to_jsonb(new) - 'created_by' - 'removed_by' - 'updated_at') is distinct from
         (to_jsonb(old) - 'created_by' - 'removed_by' - 'updated_at') then
    raise exception 'This employee has been removed. Their record can''t be changed.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger employees_removed_guard before update on public.employees
  for each row execute function private.employee_removed_guard();

create or replace function private.refuse_removed_employee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.employees e where e.id = new.employee_id and e.removed_at is not null) then
    raise exception 'This employee has been removed.' using errcode = 'P0001';
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['shift_assignments', 'house_assignments', 'employee_documents', 'employee_availability',
                           'employee_unavailability', 'employee_certifications', 'employee_qualifications',
                           'participant_preferred_workers', 'employee_locations', 'shift_attendance', 'progress_notes']
  loop
    execute format('create trigger refuse_removed_employee before insert on public.%I for each row execute function private.refuse_removed_employee()', t);
  end loop;
end $$;

-- 5. What removal would do ------------------------------------------------------
create or replace function private.employee_history_counts(p_employee uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'future_shifts', (select count(*) from public.shift_assignments a join public.shifts s on s.id = a.shift_id
                       where a.employee_id = p_employee and s.starts_at > now()),
    'past_shifts', (select count(*) from public.shift_assignments a join public.shifts s on s.id = a.shift_id
                     where a.employee_id = p_employee and s.starts_at <= now()),
    'attendance', (select count(*) from public.shift_attendance where employee_id = p_employee),
    'notes', (select count(*) from public.progress_notes where employee_id = p_employee),
    'checklists', (select count(*) from public.checklist_responses where employee_id = p_employee),
    'exceptions', (select count(*) from public.attendance_exceptions where employee_id = p_employee),
    'documents', (select count(*) from public.employee_documents where employee_id = p_employee),
    'houses', (select count(*) from public.house_assignments where employee_id = p_employee))
$$;

create or replace function public.employee_removal_preview(p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees;
  c jsonb;
begin
  select * into e from public.employees where id = p_employee;
  if e.id is null or not private.has_permission(e.organisation_id, 'users.manage') then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  c := private.employee_history_counts(p_employee);
  return c || jsonb_build_object(
    'name', e.first_name || ' ' || e.last_name,
    'removed', e.removed_at is not null,
    'has_account', e.user_id is not null,
    'is_self', e.user_id = (select auth.uid()),
    'has_history', ((c ->> 'past_shifts')::int + (c ->> 'attendance')::int + (c ->> 'notes')::int
                    + (c ->> 'checklists')::int + (c ->> 'exceptions')::int) > 0,
    'retention_years', 7);
end $$;

-- 6. Remove -------------------------------------------------------------------
create or replace function public.remove_employee(p_employee uuid, p_reason text, p_confirm_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.employees;
  v_uid uuid := (select auth.uid());
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_name text;
  v_counts jsonb;
  v_history boolean;
  v_member_rows int := 0;
  v_other_orgs int := 0;
  v_signed_out boolean := false;
  v_future int := 0;
  v_files text[];
  v_mode text;
  r record;
begin
  select * into e from public.employees where id = p_employee for update;
  if e.id is null or not private.has_permission(e.organisation_id, 'users.manage') then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if private.step_up_required() then
    raise exception 'STEP_UP_REQUIRED' using errcode = '42501', hint = 'Confirm it''s you with your passkey, then try again.';
  end if;
  if e.removed_at is not null then
    raise exception 'This employee has already been removed' using errcode = 'P0001';
  end if;
  if e.user_id = v_uid then
    raise exception 'You can''t remove yourself. Ask another administrator.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(v_reason, '')) < 10 then
    raise exception 'Give a reason (at least 10 characters)' using errcode = '22023';
  end if;
  v_name := e.first_name || ' ' || e.last_name;
  if lower(regexp_replace(btrim(coalesce(p_confirm_name, '')), '\s+', ' ', 'g')) <> lower(regexp_replace(v_name, '\s+', ' ', 'g')) then
    raise exception 'Type the employee''s full name to confirm' using errcode = '22023';
  end if;

  perform set_config('careroster.audit_redact', 'on', true);
  perform set_config('app.audit_reason', left(v_reason, 500), true);

  -- Access: membership here, the record's link to the login, invitations, notifications.
  if e.user_id is not null then
    delete from public.organisation_memberships where organisation_id = e.organisation_id and user_id = e.user_id;
    get diagnostics v_member_rows = row_count;
    select count(*) into v_other_orgs from public.organisation_memberships where user_id = e.user_id;
    if v_other_orgs = 0 and private.platform_role_of(e.user_id) is null then
      delete from auth.refresh_tokens where user_id = e.user_id::text;
      delete from auth.sessions where user_id = e.user_id;
      v_signed_out := true;
    end if;
  end if;
  delete from public.invitations
   where organisation_id = e.organisation_id and accepted_at is null
     and (employee_id = e.id or (e.email is not null and lower(email) = lower(e.email)));

  -- Upcoming work: unassign future shifts and tell the people who roster.
  delete from public.shift_assignments a using public.shifts s
   where s.id = a.shift_id and a.employee_id = e.id and s.starts_at > now();
  get diagnostics v_future = row_count;
  update public.shift_recurrences set employee_id = null where employee_id = e.id;
  delete from public.house_assignments where employee_id = e.id;
  delete from public.employee_locations where employee_id = e.id;
  delete from public.participant_preferred_workers where employee_id = e.id;
  delete from public.employee_availability where employee_id = e.id;
  delete from public.employee_unavailability where employee_id = e.id and ends_at > now();
  if e.user_id is not null then
    delete from public.notifications where organisation_id = e.organisation_id and recipient_user_id = e.user_id;
  end if;

  -- Documents and their files.
  select coalesce(array_agg(distinct p), '{}') into v_files from (
    select storage_path p from public.employee_documents where employee_id = e.id
    union select document_path from public.employee_qualifications where employee_id = e.id and document_path is not null
    union select document_path from public.employee_certifications where employee_id = e.id and document_path is not null) x;
  insert into private.storage_purge_queue (bucket, name, organisation_id, reason)
  select 'employee-documents', p, e.organisation_id, 'employee_removed' from unnest(v_files) p
  on conflict do nothing;
  delete from public.employee_documents where employee_id = e.id;
  delete from public.employee_qualifications where employee_id = e.id;
  delete from public.employee_certifications where employee_id = e.id;

  v_counts := private.employee_history_counts(e.id);
  v_history := ((v_counts ->> 'past_shifts')::int + (v_counts ->> 'attendance')::int + (v_counts ->> 'notes')::int
                + (v_counts ->> 'checklists')::int + (v_counts ->> 'exceptions')::int) > 0;

  if v_history then
    v_mode := 'archived';
    update public.employees set
      status = 'inactive', deactivated_at = coalesce(deactivated_at, now()),
      removed_at = now(), removed_by = v_uid, purge_after = (now() + interval '7 years')::date,
      user_id = null, email = null, phone = null,
      skills = '{}', experience_summary = null, preferred_locations = '{}', preferred_weekly_hours = null,
      source_reference = null
    where id = e.id;
  else
    v_mode := 'deleted';
    delete from public.employees where id = e.id;
  end if;

  insert into public.audit_logs (organisation_id, actor_user_id, action, entity_type, entity_id, changes, reason)
  values (e.organisation_id, v_uid, case v_mode when 'deleted' then 'employee_deleted' else 'employee_removed' end,
          'employee', e.id,
          jsonb_build_object('mode', v_mode, 'access_revoked', v_member_rows > 0, 'signed_out', v_signed_out,
                             'future_shifts_unassigned', v_future, 'files', coalesce(array_length(v_files, 1), 0),
                             'kept', v_counts - 'future_shifts' - 'documents' - 'houses'),
          left(v_reason, 500));

  if v_future > 0 then
    for r in select distinct m.user_id from public.organisation_memberships m
               join public.role_permissions rp on rp.role_id = m.role_id and rp.permission_key = 'shifts.allocate'
              where m.organisation_id = e.organisation_id and m.status = 'active' and m.user_id <> v_uid loop
      perform private.notify(e.organisation_id, r.user_id, 'shift_changed', 'Shifts need cover',
        v_future || ' upcoming shift' || case when v_future = 1 then ' was' else 's were' end ||
        ' unassigned because ' || v_name || ' was removed.', 'employee', null);
    end loop;
  end if;

  perform set_config('careroster.audit_redact', '', true);
  perform set_config('app.audit_reason', '', true);
  return jsonb_build_object('mode', v_mode, 'future_shifts_unassigned', v_future, 'access_revoked', v_member_rows > 0,
                            'signed_out', v_signed_out, 'files', to_jsonb(v_files));
end $$;

-- 7. Clearing files -----------------------------------------------------------
create or replace function private.can_remove_purged_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not private.document_path_in_use(p_name) and exists (
    select 1 from private.storage_purge_queue q
     where q.bucket = 'employee-documents' and q.name = p_name
       and private.has_permission(q.organisation_id, 'users.manage'))
$$;

create policy "employee documents: remove purged" on storage.objects for delete to authenticated
  using (bucket_id = 'employee-documents' and private.can_remove_purged_file(name));

-- Files still waiting (to retry), and confirming the ones that are gone.
create or replace function public.pending_storage_purge(p_org uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select q.name from private.storage_purge_queue q
   where q.organisation_id = p_org and q.bucket = 'employee-documents' and private.has_permission(p_org, 'users.manage')
   order by q.queued_at limit 500
$$;

create or replace function public.complete_storage_purge(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.has_permission(p_org, 'users.manage') then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  delete from private.storage_purge_queue q
   where q.organisation_id = p_org
     and not exists (select 1 from storage.objects o where o.bucket_id = q.bucket and o.name = q.name);
  get diagnostics n = row_count;
  return n;
end $$;

-- 8. After the retention period: anonymise ------------------------------------
create or replace function private.purge_removed_employees()
returns integer language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform set_config('careroster.employee_purge', 'on', true);
  perform set_config('careroster.audit_redact', 'on', true);
  update public.employees set
    first_name = 'Former', last_name = 'employee',
    address_line1 = null, address_line2 = null, suburb = null, state = null, postcode = null,
    position = null, commencement_date = null,
    ndis_screening_number = null, ndis_screening_expiry = null, ndis_screening_status = 'not_started',
    wwcc_number = null, wwcc_expiry = null, wwcc_status = 'not_applicable',
    purged_at = now()
  where removed_at is not null and purged_at is null and purge_after <= current_date;
  get diagnostics n = row_count;
  perform set_config('careroster.employee_purge', '', true);
  perform set_config('careroster.audit_redact', '', true);
  return n;
end $$;

do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('careroster-employee-purge', '50 16 * * *', 'select private.purge_removed_employees()');
  end if;
end $outer$;

-- 9. High-impact: needs a fresh passkey check once passkeys apply -------------
create or replace function private.is_step_up_request(p_path text, p_method text)
returns boolean language sql immutable set search_path = '' as $$
  select p_path in (
      '/rpc/assign_member_role', '/rpc/create_role', '/rpc/update_role', '/rpc/set_role_permissions',
      '/rpc/set_role_active', '/rpc/set_member_scope', '/rpc/create_role_invitation', '/rpc/create_invitation',
      '/rpc/set_invitation_scope', '/rpc/migration_approve', '/rpc/migration_rollback_chunk',
      '/rpc/platform_grant_role', '/rpc/platform_revoke_role', '/rpc/platform_set_organisation_status',
      '/rpc/platform_support_approve', '/rpc/platform_support_assign_role',
      '/rpc/set_passkey_policy', '/rpc/start_passkey_recovery',
      '/rpc/platform_set_passkey_policy', '/rpc/platform_start_passkey_recovery',
      '/rpc/remove_employee')
      or (p_path = '/organisation_memberships' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
      or (p_path = '/role_permissions' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
$$;

-- 10. Grants ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.employee_removal_preview(uuid)', 'public.remove_employee(uuid, text, text)',
                           'public.pending_storage_purge(uuid)', 'public.complete_storage_purge(uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function private.employee_history_counts(uuid) from public, authenticated;
revoke all on function private.purge_removed_employees() from public, authenticated;
revoke all on function private.employee_removed_guard() from public, authenticated;
revoke all on function private.refuse_removed_employee() from public, authenticated;
revoke all on function private.can_remove_purged_file(text) from public;
grant execute on function private.can_remove_purged_file(text) to authenticated;
