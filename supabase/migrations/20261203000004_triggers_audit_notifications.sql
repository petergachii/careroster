-- CareRoster Phase 1 — 0004: integrity triggers, audit logging, notifications

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'updated_at'
  loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Profile row for every new auth user
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.user_profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Organisation time zone must be a real IANA zone
-- ---------------------------------------------------------------------------
create or replace function private.validate_timezone()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Invalid time zone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end $$;

create trigger validate_timezone before insert or update of timezone on public.organisations
  for each row execute function private.validate_timezone();

-- ---------------------------------------------------------------------------
-- An organisation must always keep at least one active administrator
-- ---------------------------------------------------------------------------
create or replace function private.guard_last_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
declare remaining int;
begin
  if old.role = 'administrator' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'administrator' or new.status <> 'active') then
    select count(*) into remaining from public.organisation_memberships
    where organisation_id = old.organisation_id and role = 'administrator' and status = 'active' and id <> old.id;
    if remaining = 0 then
      raise exception 'An organisation must keep at least one active administrator' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger guard_last_admin before update or delete on public.organisation_memberships
  for each row execute function private.guard_last_admin();

-- ---------------------------------------------------------------------------
-- Workers cannot approve their own leave
-- ---------------------------------------------------------------------------
create or replace function private.guard_unavailability()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.is_manager(new.organisation_id) then
    if new.status is distinct from coalesce(old.status, 'pending'::public.approval_status) and new.status <> 'pending' then
      new.reviewed_by := (select auth.uid());
      new.reviewed_at := now();
    end if;
    return new;
  end if;
  -- Support worker path
  if new.kind = 'unavailable' then
    new.status := 'approved';
  else
    new.status := 'pending';   -- any create or edit of leave goes (back) to pending
  end if;
  new.reviewed_by := null;
  new.reviewed_at := null;
  return new;
end $$;

create trigger guard_unavailability before insert or update on public.employee_unavailability
  for each row execute function private.guard_unavailability();

-- ---------------------------------------------------------------------------
-- Audit logging
-- Tables passed 'redact' record which fields changed, not their values, so
-- sensitive participant data is not copied into the audit trail.
-- A reason can be attached by setting app.audit_reason for the transaction.
-- ---------------------------------------------------------------------------
create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_changes jsonb;
  v_org uuid;
  v_id uuid;
  v_redact boolean := coalesce(tg_argv[0], '') = 'redact';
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
    if v_changes is null then return new; end if;   -- nothing meaningful changed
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

create trigger audit after insert or update on public.organisations                       for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.organisation_memberships  for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.participants              for each row execute function private.audit_row('redact');
create trigger audit after insert or update or delete on public.participant_sensitive_info for each row execute function private.audit_row('redact');
create trigger audit after insert or update or delete on public.employees                 for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.shifts                    for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.shift_assignments         for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.employee_unavailability   for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- Shift status is derived from its assignments (unless the shift is in a
-- terminal or manual state).
-- ---------------------------------------------------------------------------
create or replace function private.sync_shift_status(p_shift uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  n_live int; n_accepted int; n_offered int; n_declined int;
  v_status public.shift_status;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or s.status in ('cancelled','completed','in_progress') then return; end if;

  select count(*) filter (where status in ('assigned','accepted')),
         count(*) filter (where status = 'accepted'),
         count(*) filter (where status = 'offered'),
         count(*) filter (where status = 'declined')
    into n_live, n_accepted, n_offered, n_declined
  from public.shift_assignments where shift_id = p_shift;

  v_status := case
    when n_live >= s.required_workers and n_accepted = n_live then 'accepted'
    when n_live >= s.required_workers then 'assigned'
    when n_offered > 0 then 'offered'
    when n_declined > 0 and n_live = 0 then 'declined'
    when s.status = 'draft' and n_live = 0 then 'draft'
    else 'open'
  end;

  if v_status is distinct from s.status then
    update public.shifts set status = v_status where id = p_shift;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create or replace function private.shift_label(p_shift uuid)
returns text language sql stable security definer set search_path = '' as $$
  select s.title || ' — ' ||
         to_char(s.starts_at at time zone o.timezone, 'Dy DD Mon, HH24:MI') || '–' ||
         to_char(s.ends_at at time zone o.timezone, 'HH24:MI')
  from public.shifts s join public.organisations o on o.id = s.organisation_id
  where s.id = p_shift;
$$;

create or replace function private.notify(
  p_org uuid, p_user uuid, p_type public.notification_type, p_title text, p_body text, p_entity_type text, p_entity uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (organisation_id, recipient_user_id, type, title, body, entity_type, entity_id)
  select p_org, p_user, p_type, p_title, p_body, p_entity_type, p_entity
  where p_user is not null
    and p_user is distinct from (select auth.uid())   -- don't notify people about their own action
    and exists (select 1 from public.organisation_memberships m
                where m.organisation_id = p_org and m.user_id = p_user and m.status = 'active');
$$;

create or replace function private.on_assignment_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_worker uuid;
  v_label text;
  v_worker_name text;
  v_shift_status public.shift_status;
  r record;
begin
  select e.user_id, e.first_name || ' ' || e.last_name into v_worker, v_worker_name
  from public.employees e where e.id = new.employee_id;
  v_label := private.shift_label(new.shift_id);
  select status into v_shift_status from public.shifts where id = new.shift_id;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'offered' then
      perform private.notify(new.organisation_id, v_worker, 'shift_offered', 'New shift offer', v_label, 'shift', new.shift_id);
    elsif new.status = 'assigned' then
      perform private.notify(new.organisation_id, v_worker, 'shift_assigned', 'You have been assigned a shift', v_label, 'shift', new.shift_id);
    elsif new.status in ('accepted','declined') and tg_op = 'UPDATE' then
      -- Tell whoever made the allocation; fall back to every administrator.
      for r in
        select new.created_by as uid where new.created_by is not null
        union
        select m.user_id from public.organisation_memberships m
        where new.created_by is null and m.organisation_id = new.organisation_id
          and m.role = 'administrator' and m.status = 'active'
      loop
        perform private.notify(new.organisation_id, r.uid,
          case when new.status = 'accepted' then 'shift_accepted'::public.notification_type else 'shift_declined' end,
          v_worker_name || case when new.status = 'accepted' then ' accepted a shift' else ' declined a shift' end,
          v_label || coalesce(' · Reason: ' || new.decline_reason, ''), 'shift', new.shift_id);
      end loop;
    elsif new.status = 'cancelled' and tg_op = 'UPDATE' and v_shift_status <> 'cancelled' then
      perform private.notify(new.organisation_id, v_worker, 'shift_changed', 'You have been removed from a shift', v_label, 'shift', new.shift_id);
    end if;
  end if;

  perform private.sync_shift_status(new.shift_id);
  return new;
end $$;

create trigger on_assignment_change after insert or update on public.shift_assignments
  for each row execute function private.on_assignment_change();

create or replace function private.on_shift_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_type public.notification_type;
  v_title text;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    v_type := 'shift_cancelled'; v_title := 'Shift cancelled';
  elsif (new.starts_at, new.ends_at, new.location_name, new.address_line1, new.suburb, new.title)
        is distinct from (old.starts_at, old.ends_at, old.location_name, old.address_line1, old.suburb, old.title) then
    v_type := 'shift_changed'; v_title := 'Shift details changed';
  else
    return new;
  end if;

  for r in
    select e.user_id from public.shift_assignments a join public.employees e on e.id = a.employee_id
    where a.shift_id = new.id and a.status in ('offered','assigned','accepted')
  loop
    perform private.notify(new.organisation_id, r.user_id, v_type, v_title,
      private.shift_label(new.id) || coalesce(' · ' || new.cancelled_reason, ''), 'shift', new.id);
  end loop;
  return new;
end $$;

create trigger on_shift_change after update on public.shifts
  for each row execute function private.on_shift_change();

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
