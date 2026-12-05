-- =============================================================================
-- 1.2.0 — Platform foundation (Release A)
--
-- 1. Security fix: a member with users.manage could change user_id on another
--    member's row through the API and so hand an Administrator membership to
--    an account they control (reproduced in tests; never used in production:
--    the audit log has no user_id or organisation_id changes). A membership's
--    person and organisation are now immutable, and signed-in users may only
--    update status, role and role_id.
-- 2. Platform roles, separate from organisations: readonly < support <
--    superadmin. Held in the private schema (not reachable through the API).
--    Every platform function also requires an MFA-verified session (aal2).
--    Nobody can obtain a platform role through sign-up, invitations or
--    organisation roles; the first superadmin is created by the operator with
--    private.bootstrap_platform_superadmin(email).
-- 3. Organisation suspension without deleting anything: active memberships
--    become 'org_suspended' (every existing access check requires 'active'),
--    and reactivation restores exactly those memberships.
-- 4. Append-only platform audit log.
-- 5. Aggregate-only platform views: counts and organisation profile fields,
--    never employee or participant names.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Membership hardening
-- ---------------------------------------------------------------------------
revoke update on public.organisation_memberships from authenticated, anon;
grant update (status, role, role_id) on public.organisation_memberships to authenticated;

-- Per-organisation platform state. No row means active.
create table private.organisation_platform_state (
  organisation_id          uuid primary key references public.organisations(id) on delete cascade,
  status                   text not null default 'active' check (status in ('active', 'suspended')),
  suspended_at             timestamptz,
  suspended_by             uuid references auth.users(id) on delete set null,
  suspension_reason        text,
  suspended_membership_ids uuid[] not null default '{}',
  reactivated_at           timestamptz,
  reactivated_by           uuid references auth.users(id) on delete set null,
  updated_at               timestamptz not null default now()
);

create or replace function private.guard_membership_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_platform boolean := coalesce(current_setting('app.platform_action', true), '') = 'suspension';
begin
  if tg_op = 'INSERT' then
    if new.status = 'org_suspended' and not v_platform then
      raise exception 'Invalid membership status' using errcode = '22023';
    end if;
    if new.status = 'active' and exists (
      select 1 from private.organisation_platform_state s where s.organisation_id = new.organisation_id and s.status = 'suspended') then
      raise exception 'This organisation is suspended' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.user_id is distinct from old.user_id
     or new.organisation_id is distinct from old.organisation_id then
    raise exception 'A membership''s person and organisation cannot be changed' using errcode = '42501';
  end if;
  if (new.status = 'org_suspended' or old.status = 'org_suspended') and new.status is distinct from old.status and not v_platform then
    raise exception 'Only the CareRoster platform can suspend or reactivate an organisation' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_membership_identity before insert or update on public.organisation_memberships
  for each row execute function private.guard_membership_identity();

-- The last-administrator rule doesn't apply while the platform suspends a
-- whole organisation (every membership pauses together and comes back together).
create or replace function private.guard_last_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
declare remaining int;
begin
  if coalesce(current_setting('app.platform_action', true), '') = 'suspension' then
    return coalesce(new, old);
  end if;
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

-- ---------------------------------------------------------------------------
-- 2. Platform roles
-- ---------------------------------------------------------------------------
create type public.platform_role as enum ('platform_readonly_admin', 'platform_support_admin', 'platform_superadmin');

create table private.platform_admins (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  role          public.platform_role not null,
  granted_by    uuid references auth.users(id) on delete set null,
  granted_at    timestamptz not null default now(),
  grant_reason  text not null check (char_length(btrim(grant_reason)) >= 5),
  revoked_at    timestamptz,
  revoked_by    uuid references auth.users(id) on delete set null,
  revoke_reason text
);

create or replace function private.platform_role_of(p_user uuid)
returns public.platform_role language sql stable security definer set search_path = '' as $$
  select role from private.platform_admins where user_id = p_user and revoked_at is null
$$;

-- MFA level of the current session, from the JWT Supabase issues.
create or replace function private.session_aal()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;

create or replace function private.is_platform_admin(p_min public.platform_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.platform_role_of((select auth.uid())) >= p_min, false)
     and private.session_aal() = 'aal2'
$$;

create or replace function private.require_platform(p_min public.platform_role)
returns public.platform_role language plpgsql stable security definer set search_path = '' as $$
declare v_role public.platform_role := private.platform_role_of((select auth.uid()));
begin
  if v_role is null or v_role < p_min then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if private.session_aal() <> 'aal2' then
    raise exception 'MFA_REQUIRED' using errcode = '42501', hint = 'Verify with your authenticator app first.';
  end if;
  return v_role;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Append-only platform audit log
-- ---------------------------------------------------------------------------
create table private.platform_audit_events (
  id              bigint generated always as identity primary key,
  actor_user_id   uuid,
  actor_email     text,
  actor_role      public.platform_role,
  organisation_id uuid,             -- no foreign key: history outlives an organisation
  action          text not null check (char_length(action) between 1 and 60),
  target_type     text,
  target_id       text,
  reason          text,
  metadata        jsonb not null default '{}'::jsonb,
  outcome         text not null default 'success' check (outcome in ('success', 'denied', 'failure')),
  created_at      timestamptz not null default now()
);
create index platform_audit_events_created_idx on private.platform_audit_events (created_at desc);
create index platform_audit_events_org_idx on private.platform_audit_events (organisation_id, created_at desc);

create or replace function private.platform_audit_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Platform audit events cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger platform_audit_no_update before update or delete on private.platform_audit_events
  for each row execute function private.platform_audit_immutable();
create trigger platform_audit_no_truncate before truncate on private.platform_audit_events
  for each statement execute function private.platform_audit_immutable();

create or replace function private.platform_log(
  p_action text, p_org uuid, p_target_type text, p_target_id text, p_reason text, p_metadata jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into private.platform_audit_events (actor_user_id, actor_email, actor_role, organisation_id, action, target_type, target_id, reason, metadata)
  select (select auth.uid()), (select email from auth.users where id = (select auth.uid())),
         private.platform_role_of((select auth.uid())), p_org, p_action, p_target_type, p_target_id, p_reason, coalesce(p_metadata, '{}'::jsonb)
$$;

-- ---------------------------------------------------------------------------
-- Bootstrap (operator only: not executable through the API)
-- ---------------------------------------------------------------------------
create or replace function private.bootstrap_platform_superadmin(p_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  if exists (select 1 from private.platform_admins where role = 'platform_superadmin' and revoked_at is null) then
    raise exception 'A platform superadmin already exists; grant further roles from /platform' using errcode = 'P0001';
  end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'No account with that email' using errcode = 'P0002'; end if;
  insert into private.platform_admins (user_id, role, grant_reason)
  values (v_user, 'platform_superadmin', 'Initial platform superadmin (operator bootstrap)')
  on conflict (user_id) do update set role = 'platform_superadmin', revoked_at = null, revoked_by = null, revoke_reason = null,
    granted_at = now(), granted_by = null, grant_reason = 'Initial platform superadmin (operator bootstrap)';
  insert into private.platform_audit_events (actor_user_id, actor_email, action, target_type, target_id, reason)
  values (null, 'operator', 'platform_role_granted', 'user', v_user::text, 'Initial platform superadmin (operator bootstrap)');
  return v_user;
end $$;

-- ---------------------------------------------------------------------------
-- Who am I (no MFA needed: tells the app whether to ask for it)
-- ---------------------------------------------------------------------------
create or replace function public.platform_whoami()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when r is null then null
              else jsonb_build_object('role', r, 'aal', private.session_aal(), 'mfa_verified', private.session_aal() = 'aal2') end
  from (select private.platform_role_of((select auth.uid())) as r) x
$$;

-- Organisations the signed-in person belongs to that the platform has suspended.
create or replace function public.my_suspended_organisations()
returns table (organisation_id uuid, name text, suspended_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id, coalesce(o.trading_name, o.legal_name), s.suspended_at
  from public.organisation_memberships m
  join public.organisations o on o.id = m.organisation_id
  left join private.organisation_platform_state s on s.organisation_id = o.id
  where m.user_id = (select auth.uid()) and m.status = 'org_suspended'
$$;

-- ---------------------------------------------------------------------------
-- 5. Aggregate platform views
-- ---------------------------------------------------------------------------
create or replace function public.platform_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform('platform_readonly_admin');
  return jsonb_build_object(
    'organisations', (select count(*) from public.organisations where archived_at is null),
    'suspended', (select count(*) from private.organisation_platform_state where status = 'suspended'),
    'employees', (select count(*) from public.employees where status <> 'inactive'),
    'participants', (select count(*) from public.participants where archived_at is null),
    'locations', (select count(*) from public.service_locations),
    'members', (select count(*) from public.organisation_memberships where status = 'active'),
    'users', (select count(*) from auth.users),
    'active_users_30d', (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
    'pending_invitations', (select count(*) from public.invitations where accepted_at is null and revoked_at is null and expires_at > now()),
    'storage', (select coalesce(jsonb_object_agg(bucket_id, jsonb_build_object('files', n, 'bytes', b)), '{}'::jsonb)
                from (select bucket_id, count(*) n, coalesce(sum((metadata ->> 'size')::bigint), 0) b
                      from storage.objects group by bucket_id) x),
    'platform_admins', (select count(*) from private.platform_admins where revoked_at is null),
    'recent_events', (select coalesce(jsonb_agg(e order by e.created_at desc), '[]'::jsonb) from (
        select pe.id, pe.created_at, pe.action, pe.actor_email, pe.outcome, pe.reason,
               (select coalesce(o.trading_name, o.legal_name) from public.organisations o where o.id = pe.organisation_id) as organisation
        from private.platform_audit_events pe order by pe.created_at desc limit 10) e)
  );
end $$;

create or replace function public.platform_organisations(p_search text default null, p_status text default null)
returns table (id uuid, name text, legal_name text, abn text, state text, plan text, status text, created_at timestamptz,
               members bigint, employees bigint, participants bigint, locations bigint, last_activity timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform private.require_platform('platform_readonly_admin');
  if p_status is not null and p_status not in ('active', 'suspended') then
    raise exception 'Invalid status filter' using errcode = '22023';
  end if;
  return query
  select o.id, coalesce(o.trading_name, o.legal_name), o.legal_name, o.abn::text, o.state, o.plan,
         coalesce(s.status, 'active'), o.created_at,
         (select count(*) from public.organisation_memberships m where m.organisation_id = o.id and m.status in ('active', 'org_suspended')),
         (select count(*) from public.employees e where e.organisation_id = o.id and e.status <> 'inactive'),
         (select count(*) from public.participants p where p.organisation_id = o.id and p.archived_at is null),
         (select count(*) from public.service_locations l where l.organisation_id = o.id),
         (select max(a.created_at) from public.audit_logs a where a.organisation_id = o.id)
  from public.organisations o
  left join private.organisation_platform_state s on s.organisation_id = o.id
  where o.archived_at is null
    and (p_status is null or coalesce(s.status, 'active') = p_status)
    and (v_q is null or o.legal_name ilike '%' || v_q || '%' or o.trading_name ilike '%' || v_q || '%' or o.abn::text = regexp_replace(v_q, '\s', '', 'g'))
  order by coalesce(o.trading_name, o.legal_name);
end $$;

create or replace function public.platform_organisation(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.organisations; s private.organisation_platform_state;
begin
  perform private.require_platform('platform_readonly_admin');
  select * into o from public.organisations where id = p_org;
  if not found then raise exception 'Organisation not found' using errcode = 'P0002'; end if;
  select * into s from private.organisation_platform_state where organisation_id = p_org;
  return jsonb_build_object(
    'id', o.id, 'name', coalesce(o.trading_name, o.legal_name), 'legal_name', o.legal_name, 'trading_name', o.trading_name,
    'abn', o.abn, 'business_email', o.business_email, 'phone', o.phone, 'suburb', o.suburb, 'state', o.state,
    'timezone', o.timezone, 'plan', o.plan, 'created_at', o.created_at, 'archived_at', o.archived_at,
    'status', coalesce(s.status, 'active'), 'suspended_at', s.suspended_at, 'suspension_reason', s.suspension_reason,
    'reactivated_at', s.reactivated_at,
    'counts', jsonb_build_object(
      'members', (select count(*) from public.organisation_memberships m where m.organisation_id = p_org and m.status in ('active', 'org_suspended')),
      'administrators', (select count(*) from public.organisation_memberships m where m.organisation_id = p_org and m.role = 'administrator' and m.status in ('active', 'org_suspended')),
      'employees', (select count(*) from public.employees e where e.organisation_id = p_org and e.status <> 'inactive'),
      'participants', (select count(*) from public.participants p where p.organisation_id = p_org and p.archived_at is null),
      'locations', (select count(*) from public.service_locations l where l.organisation_id = p_org),
      'shifts_30d', (select count(*) from public.shifts sh where sh.organisation_id = p_org and sh.starts_at > now() - interval '30 days'),
      'documents', (select count(*) from public.employee_documents d where d.organisation_id = p_org),
      'roles', (select count(*) from public.roles r where r.organisation_id = p_org and r.active),
      'storage_bytes', (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects
                        where bucket_id = 'employee-documents' and (storage.foldername(name))[1] = p_org::text)
    ),
    'last_activity', (select max(created_at) from public.audit_logs where organisation_id = p_org),
    'events', (select coalesce(jsonb_agg(e order by e.created_at desc), '[]'::jsonb) from (
       select id, created_at, action, actor_email, reason, outcome from private.platform_audit_events
       where organisation_id = p_org order by created_at desc limit 20) e)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 3. Suspend and reactivate (superadmin, with a reason; nothing is deleted)
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_organisation_status(p_org uuid, p_status text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  s private.organisation_platform_state;
  v_ids uuid[];
  v_count int;
begin
  perform private.require_platform('platform_superadmin');
  if p_status not in ('active', 'suspended') then raise exception 'Choose active or suspended' using errcode = '22023'; end if;
  if char_length(v_reason) < 10 then raise exception 'Give a reason (at least 10 characters)' using errcode = '22023'; end if;
  if not exists (select 1 from public.organisations where id = p_org) then
    raise exception 'Organisation not found' using errcode = 'P0002';
  end if;
  insert into private.organisation_platform_state (organisation_id) values (p_org) on conflict do nothing;
  select * into s from private.organisation_platform_state where organisation_id = p_org for update;

  perform set_config('app.platform_action', 'suspension', true);
  if p_status = 'suspended' then
    if s.status = 'suspended' then raise exception 'Already suspended' using errcode = 'P0001'; end if;
    perform set_config('app.audit_reason', 'Organisation suspended by the CareRoster platform: ' || v_reason, true);
    with changed as (
      update public.organisation_memberships set status = 'org_suspended'
      where organisation_id = p_org and status = 'active' returning id)
    select coalesce(array_agg(id), '{}') into v_ids from changed;
    update private.organisation_platform_state
       set status = 'suspended', suspended_at = now(), suspended_by = (select auth.uid()), suspension_reason = v_reason,
           suspended_membership_ids = v_ids, updated_at = now()
     where organisation_id = p_org;
    v_count := cardinality(v_ids);
    perform private.platform_log('organisation_suspended', p_org, 'organisation', p_org::text, v_reason,
                                 jsonb_build_object('memberships_paused', v_count));
  else
    if s.status <> 'suspended' then raise exception 'Not suspended' using errcode = 'P0001'; end if;
    perform set_config('app.audit_reason', 'Organisation reactivated by the CareRoster platform: ' || v_reason, true);
    -- Restore exactly the memberships suspension paused.
    update public.organisation_memberships set status = 'active'
     where organisation_id = p_org and status = 'org_suspended' and id = any (s.suspended_membership_ids);
    get diagnostics v_count = row_count;
    update private.organisation_platform_state
       set status = 'active', reactivated_at = now(), reactivated_by = (select auth.uid()), suspended_membership_ids = '{}', updated_at = now()
     where organisation_id = p_org;
    perform private.platform_log('organisation_reactivated', p_org, 'organisation', p_org::text, v_reason,
                                 jsonb_build_object('memberships_restored', v_count));
  end if;
  perform set_config('app.platform_action', '', true);
  return jsonb_build_object('status', p_status, 'memberships', v_count);
end $$;

-- ---------------------------------------------------------------------------
-- Platform administrators (superadmin)
-- ---------------------------------------------------------------------------
create or replace function public.platform_admins_list()
returns table (user_id uuid, email text, role public.platform_role, granted_at timestamptz, granted_by_email text,
               grant_reason text, revoked_at timestamptz, mfa_factors int, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform('platform_support_admin');
  return query
  select a.user_id, u.email::text, a.role, a.granted_at, g.email::text, a.grant_reason, a.revoked_at,
         (select count(*)::int from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified'),
         u.last_sign_in_at
  from private.platform_admins a
  join auth.users u on u.id = a.user_id
  left join auth.users g on g.id = a.granted_by
  order by a.revoked_at nulls first, a.role desc, u.email;
end $$;

create or replace function public.platform_grant_role(p_email text, p_role public.platform_role, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_platform('platform_superadmin');
  if char_length(v_reason) < 10 then raise exception 'Give a reason (at least 10 characters)' using errcode = '22023'; end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(coalesce(p_email, '')));
  if v_user is null then raise exception 'No CareRoster account uses that email. They need to sign up first.' using errcode = 'P0002'; end if;
  if v_user = (select auth.uid()) then raise exception 'You cannot change your own platform role' using errcode = '42501'; end if;
  insert into private.platform_admins (user_id, role, granted_by, grant_reason)
  values (v_user, p_role, (select auth.uid()), v_reason)
  on conflict (user_id) do update set role = excluded.role, granted_by = excluded.granted_by, granted_at = now(),
    grant_reason = excluded.grant_reason, revoked_at = null, revoked_by = null, revoke_reason = null;
  perform private.platform_log('platform_role_granted', null, 'user', v_user::text, v_reason, jsonb_build_object('role', p_role));
  return v_user;
end $$;

create or replace function public.platform_revoke_role(p_user uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_reason text := btrim(coalesce(p_reason, '')); a private.platform_admins;
begin
  perform private.require_platform('platform_superadmin');
  if char_length(v_reason) < 10 then raise exception 'Give a reason (at least 10 characters)' using errcode = '22023'; end if;
  if p_user = (select auth.uid()) then raise exception 'You cannot remove your own platform role' using errcode = '42501'; end if;
  select * into a from private.platform_admins where user_id = p_user and revoked_at is null for update;
  if not found then raise exception 'Not a platform administrator' using errcode = 'P0002'; end if;
  if a.role = 'platform_superadmin' and (select count(*) from private.platform_admins
       where role = 'platform_superadmin' and revoked_at is null) <= 1 then
    raise exception 'The platform must keep at least one superadmin' using errcode = 'P0001';
  end if;
  update private.platform_admins set revoked_at = now(), revoked_by = (select auth.uid()), revoke_reason = v_reason where user_id = p_user;
  perform private.platform_log('platform_role_revoked', null, 'user', p_user::text, v_reason, jsonb_build_object('role', a.role));
end $$;

create or replace function public.platform_audit(p_org uuid default null, p_before bigint default null, p_limit int default 50)
returns table (id bigint, created_at timestamptz, actor_email text, actor_role public.platform_role, organisation_id uuid,
               organisation text, action text, target_type text, target_id text, reason text, metadata jsonb, outcome text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform('platform_readonly_admin');
  return query
  select e.id, e.created_at, e.actor_email, e.actor_role, e.organisation_id,
         (select coalesce(o.trading_name, o.legal_name) from public.organisations o where o.id = e.organisation_id),
         e.action, e.target_type, e.target_id, e.reason, e.metadata, e.outcome
  from private.platform_audit_events e
  where (p_org is null or e.organisation_id = p_org) and (p_before is null or e.id < p_before)
  order by e.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on table private.organisation_platform_state, private.platform_admins, private.platform_audit_events from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.platform_whoami()', 'public.my_suspended_organisations()', 'public.platform_overview()',
    'public.platform_organisations(text, text)', 'public.platform_organisation(uuid)',
    'public.platform_set_organisation_status(uuid, text, text)', 'public.platform_admins_list()',
    'public.platform_grant_role(text, public.platform_role, text)', 'public.platform_revoke_role(uuid, text)',
    'public.platform_audit(uuid, bigint, integer)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
revoke all on function private.send_document_reminders() from authenticated;
revoke all on function private.generate_pattern_shifts(public.shift_recurrences, date, date, text) from authenticated;
revoke all on function private.notify_roster_batch(uuid, uuid, public.notification_type, text, text, uuid) from authenticated;
revoke all on function private.bootstrap_platform_superadmin(text) from authenticated, service_role;
revoke all on function private.platform_log(text, uuid, text, text, text, jsonb) from authenticated;
revoke all on function private.platform_role_of(uuid) from authenticated;
