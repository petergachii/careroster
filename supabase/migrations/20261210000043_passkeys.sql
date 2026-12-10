-- =============================================================================
-- 1.2.6 — Passkeys for every account (Stage 2 of the security remediation)
--
-- Architecture (approved 10 Dec 2026): password + a passkey as the second
-- factor, using Supabase Auth's WebAuthn MFA factor. A successful passkey
-- check gives the session aal2 with `mfa/webauthn` (and its time) in `amr`,
-- which the database reads from the JWT. Nothing is trusted from the browser.
--
-- Enforcement, all server-side:
--   * Every Data API request (tables and RPCs) passes public.pre_request_check
--     (PostgREST db_pre_request). After a person's deadline, a session without
--     a passkey is refused with PASSKEY_REQUIRED, except the three calls the
--     sign-in and set-up pages need. High-impact calls (role and member
--     changes, invitations, bulk import and rollback, platform actions,
--     security settings, recovery) need a passkey check from the last
--     15 minutes (STEP_UP_REQUIRED) once the person has a passkey or a
--     deadline that applies to them has passed.
--   * Storage and Realtime don't use the Data API, so employee document
--     policies and notifications check the same rule themselves.
--   * Privileged permissions (users, roles, organisation, settings, import,
--     audit, document review and configuration) count only for a passkey
--     session once the organisation's privileged deadline has passed.
--   * Platform functions need a passkey once the platform deadline passes.
--
-- Deadlines start empty: nothing is enforced until an administrator sets one
-- (at least 24 hours ahead, at most 30 days). TOTP stays a way to reach aal2
-- to add a passkey, never a substitute after the deadline.
--
-- Additive: new tables and functions; three permission helpers and the
-- platform guard gain one condition each; storage policies gain one condition.
-- =============================================================================

-- 1. Settings -----------------------------------------------------------------
create table public.organisation_security (
  organisation_id          uuid primary key references public.organisations(id) on delete cascade,
  passkey_everyone_from    timestamptz,
  passkey_privileged_from  timestamptz,
  updated_at               timestamptz not null default now(),
  updated_by               uuid references auth.users(id) on delete set null,
  check (passkey_privileged_from is null or passkey_everyone_from is null or passkey_privileged_from <= passkey_everyone_from)
);
alter table public.organisation_security enable row level security;
create policy os_select on public.organisation_security for select to authenticated
  using (private.is_member(organisation_id));
revoke all on table public.organisation_security from anon;
revoke insert, update, delete, truncate, references, trigger on table public.organisation_security from authenticated;
grant select on table public.organisation_security to authenticated;

create table private.platform_security (
  id               boolean primary key default true check (id),
  passkey_from     timestamptz,
  step_up_minutes  integer not null default 15 check (step_up_minutes between 5 and 60),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id) on delete set null
);
insert into private.platform_security (id) values (true);

create table private.passkey_recoveries (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid references public.organisations(id) on delete cascade,  -- null: started by the platform
  user_id          uuid not null references auth.users(id) on delete cascade,
  requested_by     uuid references auth.users(id) on delete set null,
  reason           text not null check (char_length(reason) between 10 and 500),
  factors_removed  integer not null default 0,
  sessions_ended   integer not null default 0,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '24 hours'
);
create index passkey_recoveries_user_idx on private.passkey_recoveries (user_id, created_at desc);
create index passkey_recoveries_org_idx on private.passkey_recoveries (organisation_id, created_at desc);
revoke all on table private.platform_security from public, anon, authenticated;
revoke all on table private.passkey_recoveries from public, anon, authenticated;

-- 2. What the session proves (from the JWT Supabase signs) ---------------------
create or replace function private.session_claims()
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

-- When this session last verified a passkey, or null.
create or replace function private.session_passkey_at()
returns timestamptz language sql stable set search_path = '' as $$
  select case when c ->> 'aal' = 'aal2' and jsonb_typeof(c -> 'amr') = 'array' then
    (select to_timestamp(max((e ->> 'timestamp')::double precision))
       from jsonb_array_elements(c -> 'amr') e
      where jsonb_typeof(e) = 'object' and e ->> 'method' = 'mfa/webauthn'
        and coalesce(e ->> 'timestamp', '') ~ '^[0-9]{1,12}(\.[0-9]+)?$')
  end
  from (select private.session_claims() as c) s
$$;

create or replace function private.session_has_passkey()
returns boolean language sql stable set search_path = '' as $$
  select private.session_passkey_at() is not null
$$;

create or replace function private.user_has_passkey(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors f
                 where f.user_id = p_user and f.factor_type::text = 'webauthn' and f.status::text = 'verified')
$$;

-- 3. Deadlines -------------------------------------------------------------------
-- The earliest deadline that applies to a person: any organisation they're an
-- active member of, and the platform's if they're platform staff.
create or replace function private.passkey_deadline(p_user uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select least(
    (select min(s.passkey_everyone_from)
       from public.organisation_memberships m
       join public.organisation_security s on s.organisation_id = m.organisation_id
      where m.user_id = p_user and m.status = 'active'),
    (select p.passkey_from from private.platform_security p
      where p.id and private.platform_role_of(p_user) is not null))
$$;

-- Privileged permissions need a passkey from the earlier of the two dates.
create or replace function private.privileged_passkey_deadline(p_org uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select least(s.passkey_privileged_from, s.passkey_everyone_from)
  from public.organisation_security s where s.organisation_id = p_org
$$;

create or replace function private.step_up_minutes()
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select step_up_minutes from private.platform_security where id), 15)
$$;

-- 4. Decisions -----------------------------------------------------------------
-- The rule for everyone: after the deadline, only a passkey session gets in.
create or replace function private.auth_policy_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is null
      or private.session_has_passkey()
      or coalesce(private.passkey_deadline((select auth.uid())) > now(), true)
$$;

create or replace function private.is_privileged_permission(p_key text)
returns boolean language sql immutable set search_path = '' as $$
  select p_key in ('users.manage', 'roles.manage', 'organisation.update', 'settings.manage',
                   'data.import', 'audit.view', 'documents.review', 'documents.configure')
$$;

create or replace function private.privileged_auth_ok(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.session_has_passkey() or coalesce(private.privileged_passkey_deadline(p_org) > now(), true)
$$;

create or replace function private.platform_passkey_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.session_has_passkey()
      or coalesce((select passkey_from > now() from private.platform_security where id), true)
$$;

-- Whether a high-impact action needs a fresh passkey check: once the person
-- has a passkey, or once any deadline that applies to them has passed.
create or replace function private.step_up_required()
returns boolean language sql stable security definer set search_path = '' as $$
  select (private.user_has_passkey(u)
          or exists (select 1 from public.organisation_memberships m
                       join public.organisation_security s on s.organisation_id = m.organisation_id
                      where m.user_id = u and m.status = 'active'
                        and least(s.passkey_privileged_from, s.passkey_everyone_from) <= now())
          or (private.platform_role_of(u) is not null
              and coalesce((select passkey_from <= now() from private.platform_security where id), false)))
     and coalesce(private.session_passkey_at() < now() - make_interval(mins => private.step_up_minutes()), true)
  from (select (select auth.uid()) as u) x
$$;

create or replace function private.is_step_up_request(p_path text, p_method text)
returns boolean language sql immutable set search_path = '' as $$
  select p_path in (
      '/rpc/assign_member_role', '/rpc/create_role', '/rpc/update_role', '/rpc/set_role_permissions',
      '/rpc/set_role_active', '/rpc/set_member_scope', '/rpc/create_role_invitation', '/rpc/create_invitation',
      '/rpc/set_invitation_scope', '/rpc/migration_approve', '/rpc/migration_rollback_chunk',
      '/rpc/platform_grant_role', '/rpc/platform_revoke_role', '/rpc/platform_set_organisation_status',
      '/rpc/platform_support_approve', '/rpc/platform_support_assign_role',
      '/rpc/set_passkey_policy', '/rpc/start_passkey_recovery',
      '/rpc/platform_set_passkey_policy', '/rpc/platform_start_passkey_recovery')
      or (p_path = '/organisation_memberships' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
      or (p_path = '/role_permissions' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
$$;

-- 5. Every Data API request -----------------------------------------------------
create or replace function public.pre_request_check()
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text := coalesce(current_setting('request.path', true), '');
  v_method text := upper(coalesce(current_setting('request.method', true), ''));
begin
  if coalesce(private.session_claims() ->> 'role', '') <> 'authenticated' or (select auth.uid()) is null then
    return;
  end if;
  -- What the sign-in check and the passkey set-up page need.
  if v_path in ('/rpc/my_security_status', '/rpc/my_security_overview', '/rpc/record_account_security_event') then
    return;
  end if;
  if not private.auth_policy_ok() then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'PASSKEY_REQUIRED', 'message', 'Verify with your passkey to continue.',
                                  'hint', 'Add or use a passkey on the Account security page.')::text,
      detail = json_build_object('status', 403, 'headers', json_build_object())::text;
  end if;
  if private.is_step_up_request(v_path, v_method) and private.step_up_required() then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'STEP_UP_REQUIRED', 'message', 'Confirm it''s you with your passkey, then try again.',
                                  'hint', 'Changes like this need a passkey check in the last few minutes.')::text,
      detail = json_build_object('status', 403, 'headers', json_build_object())::text;
  end if;
exception
  when sqlstate 'PGRST' then raise;
  -- A fault in this check must not take the whole API down; RLS still applies.
  when others then return;
end $$;

-- 6. Permissions: privileged keys need a passkey after the privileged deadline -
create or replace function private.has_permission(p_org uuid, p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.organisation_memberships m
    join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
    join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
    where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active'
  ) and (not private.is_privileged_permission(p_key) or private.privileged_auth_ok(p_org));
$$;

create or replace function private.has_permission_unscoped(p_org uuid, p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.organisation_memberships m
    join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
    join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
    where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active'
      and (m.scope_all or not private.is_scoped_permission(p_key))
  ) and (not private.is_privileged_permission(p_key) or private.privileged_auth_ok(p_org));
$$;

create or replace function private.orgs_with_permission_unscoped(p_key text)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.organisation_id
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
  join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
  where m.user_id = (select auth.uid()) and m.status = 'active'
    and (m.scope_all or not private.is_scoped_permission(p_key))
    and (not private.is_privileged_permission(p_key) or private.privileged_auth_ok(m.organisation_id));
$$;

create or replace function private.scoped_location_ids(p_key text)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select ml.location_id
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
  join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
  join public.membership_locations ml on ml.membership_id = m.id
  where m.user_id = (select auth.uid()) and m.status = 'active' and not m.scope_all
    and private.is_scoped_permission(p_key)
    and (not private.is_privileged_permission(p_key) or private.privileged_auth_ok(m.organisation_id));
$$;

-- 7. Platform functions -----------------------------------------------------------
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
  if not private.platform_passkey_ok() then
    raise exception 'PASSKEY_REQUIRED' using errcode = '42501', hint = 'Verify with your passkey first.';
  end if;
  return v_role;
end $$;

create or replace function private.is_platform_admin(p_min public.platform_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.platform_role_of((select auth.uid())) >= p_min, false)
     and private.session_aal() = 'aal2'
     and private.platform_passkey_ok()
$$;

-- 8. Storage and Realtime (not covered by the Data API check) -------------------
alter policy "employee documents: read" on storage.objects
  using (bucket_id = 'employee-documents' and private.auth_policy_ok()
         and ((name in (select d.storage_path from public.employee_documents d))
              or (owner_id = (select auth.uid())::text and not private.document_path_in_use(name))));
alter policy "employee documents: upload" on storage.objects
  with check (bucket_id = 'employee-documents' and private.auth_policy_ok() and private.can_upload_document_file(name));
alter policy "employee documents: remove unused" on storage.objects
  using (bucket_id = 'employee-documents' and private.auth_policy_ok()
         and owner_id = (select auth.uid())::text and not private.document_path_in_use(name));
alter policy "employee documents: remove rolled-back imports" on storage.objects
  using (bucket_id = 'employee-documents' and private.auth_policy_ok() and private.can_remove_import_file(name));

create policy notif_passkey on public.notifications as restrictive for select to authenticated
  using (private.auth_policy_ok());

-- 9. A person's own security ------------------------------------------------------
create or replace function public.my_security_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'has_passkey', private.user_has_passkey(u),
    'passkeys', (select count(*) from auth.mfa_factors f where f.user_id = u and f.factor_type::text = 'webauthn' and f.status::text = 'verified'),
    'has_totp', exists (select 1 from auth.mfa_factors f where f.user_id = u and f.factor_type::text = 'totp' and f.status::text = 'verified'),
    'session_aal', private.session_aal(),
    'session_passkey_at', private.session_passkey_at(),
    'deadline', private.passkey_deadline(u),
    'privileged_deadline', (
      select min(least(s.passkey_privileged_from, s.passkey_everyone_from))
        from public.organisation_memberships m
        join public.organisation_security s on s.organisation_id = m.organisation_id
       where m.user_id = u and m.status = 'active'
         and exists (select 1 from public.role_permissions rp
                      where rp.role_id = m.role_id and private.is_privileged_permission(rp.permission_key))),
    'required_now', not private.auth_policy_ok(),
    'step_up_minutes', private.step_up_minutes(),
    'step_up_required', private.step_up_required())
  from (select (select auth.uid()) as u) x
  where u is not null
$$;

create or replace function public.my_security_overview()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'factors', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', f.id, 'type', f.factor_type::text, 'name', f.friendly_name, 'status', f.status::text,
               'created_at', f.created_at,
               'last_used', (select max(c.verified_at) from auth.mfa_challenges c where c.factor_id = f.id))
             order by f.created_at)
      from auth.mfa_factors f where f.user_id = u and f.status::text = 'verified'), '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'created_at', s.created_at,
               'last_active', greatest(s.updated_at, s.refreshed_at::timestamptz),
               'device', left(coalesce(s.user_agent, ''), 200), 'aal', s.aal::text,
               'current', s.id::text = private.session_claims() ->> 'session_id')
             order by greatest(s.updated_at, s.refreshed_at::timestamptz) desc nulls last)
      from (select * from auth.sessions where user_id = u
             order by greatest(updated_at, refreshed_at::timestamptz) desc nulls last limit 20) s), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at) order by e.created_at desc)
      from (select kind, created_at from private.security_events
             where detail ->> 'user_id' = u::text order by created_at desc limit 20) e), '[]'::jsonb),
    'recoveries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', r.created_at,
               'status', case
                 when exists (select 1 from auth.mfa_factors f where f.user_id = u and f.factor_type::text = 'webauthn'
                                and f.status::text = 'verified' and f.created_at > r.created_at) then 'completed'
                 when r.expires_at < now() then 'expired' else 'open' end)
             order by r.created_at desc)
      from (select * from private.passkey_recoveries where user_id = u order by created_at desc limit 5) r), '[]'::jsonb))
  from (select (select auth.uid()) as u) x
  where u is not null
$$;

create or replace function public.record_account_security_event(p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_prefix text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('password_changed', 'passkey_added', 'passkey_removed', 'other_sessions_ended') then
    raise exception 'Invalid event' using errcode = '22023';
  end if;
  v_prefix := left(encode(pg_catalog.sha256(convert_to(v_uid::text, 'UTF8')), 'hex'), 12);
  if exists (select 1 from private.security_events
             where kind = p_kind and key_prefix = v_prefix and created_at > now() - interval '1 minute') then
    return;
  end if;
  insert into private.security_events (kind, key_prefix, detail)
  values (p_kind, v_prefix, jsonb_build_object('user_id', v_uid));
end $$;

-- 10. Organisation settings and coverage -----------------------------------------
create or replace function private.check_passkey_date(p_new timestamptz, p_old timestamptz, p_label text)
returns void language plpgsql stable set search_path = '' as $$
begin
  if p_old is not null and p_old <= now() and p_new is distinct from p_old then
    raise exception '% is already in force and can''t be changed here', p_label using errcode = 'P0001';
  end if;
  if p_new is not null and p_new is distinct from p_old
     and (p_new < now() + interval '23 hours 55 minutes' or p_new > now() + interval '30 days') then
    raise exception '% must be between 24 hours and 30 days from now', p_label using errcode = '22023';
  end if;
end $$;

create or replace function public.set_passkey_policy(p_org uuid, p_everyone_from timestamptz, p_privileged_from timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.organisation_security;
  v_org public.organisations;
  r record;
begin
  if not private.has_permission(p_org, 'users.manage') then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  select * into v_org from public.organisations where id = p_org;
  select * into s from public.organisation_security where organisation_id = p_org for update;
  perform private.check_passkey_date(p_everyone_from, s.passkey_everyone_from, 'The date for everyone');
  perform private.check_passkey_date(p_privileged_from, s.passkey_privileged_from, 'The date for administrators');
  if p_privileged_from is not null and p_everyone_from is not null and p_privileged_from > p_everyone_from then
    raise exception 'Administrators can''t have a later date than everyone else' using errcode = '22023';
  end if;
  insert into public.organisation_security (organisation_id, passkey_everyone_from, passkey_privileged_from, updated_at, updated_by)
  values (p_org, p_everyone_from, p_privileged_from, now(), (select auth.uid()))
  on conflict (organisation_id) do update set
    passkey_everyone_from = excluded.passkey_everyone_from,
    passkey_privileged_from = excluded.passkey_privileged_from,
    updated_at = now(), updated_by = excluded.updated_by;
  insert into public.audit_logs (organisation_id, actor_user_id, action, entity_type, entity_id, changes)
  values (p_org, (select auth.uid()), 'passkey_policy_changed', 'organisation', p_org, jsonb_build_object(
    'everyone_from', jsonb_build_array(s.passkey_everyone_from, p_everyone_from),
    'privileged_from', jsonb_build_array(s.passkey_privileged_from, p_privileged_from)));
  if p_everyone_from is not null and p_everyone_from is distinct from s.passkey_everyone_from then
    for r in select m.user_id from public.organisation_memberships m where m.organisation_id = p_org and m.status = 'active' loop
      perform private.notify(p_org, r.user_id, 'security_notice', 'Set up a passkey',
        'From ' || to_char(p_everyone_from at time zone v_org.timezone, 'FMDD Mon YYYY, FMHH12:MI am') ||
        ', signing in to ' || coalesce(v_org.trading_name, v_org.legal_name) ||
        ' needs a passkey (Face ID, Touch ID, Windows Hello, your device PIN or a security key). Set one up in Account security.',
        'organisation', p_org);
    end loop;
  end if;
end $$;

create or replace function public.org_passkey_coverage(p_org uuid)
returns table (user_id uuid, full_name text, role_name text, passkeys integer, has_totp boolean,
               last_passkey_use timestamptz, privileged boolean, open_recovery boolean)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(p.full_name, 'Unknown'), r.name,
         (select count(*)::int from auth.mfa_factors f where f.user_id = m.user_id and f.factor_type::text = 'webauthn' and f.status::text = 'verified'),
         exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.factor_type::text = 'totp' and f.status::text = 'verified'),
         (select max(c.verified_at) from auth.mfa_challenges c join auth.mfa_factors f on f.id = c.factor_id
           where f.user_id = m.user_id and f.factor_type::text = 'webauthn'),
         exists (select 1 from public.role_permissions rp where rp.role_id = m.role_id and private.is_privileged_permission(rp.permission_key)),
         exists (select 1 from private.passkey_recoveries x where x.user_id = m.user_id and x.organisation_id = p_org and x.expires_at > now()
                   and not exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.factor_type::text = 'webauthn'
                                     and f.status::text = 'verified' and f.created_at > x.created_at))
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id
  left join public.user_profiles p on p.id = m.user_id
  where m.organisation_id = p_org and m.status = 'active' and private.has_permission(p_org, 'users.manage')
  order by 4, 2
$$;

-- 11. Recovery ---------------------------------------------------------------------
-- Removes a person's passkeys (and, if asked, their authenticator app) and ends
-- their sessions, so they can sign in with their password and add a new
-- passkey. It grants nothing: after the deadline they can't reach any data
-- until they have. Recorded, time-limited (24 hours to complete) and notified.
create or replace function private.do_passkey_recovery(p_org uuid, p_user uuid, p_reason text, p_include_totp boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_factors int;
  v_sessions int;
begin
  if p_user = (select auth.uid()) then
    raise exception 'You can''t reset your own passkeys' using errcode = 'P0001';
  end if;
  if char_length(coalesce(v_reason, '')) < 10 then
    raise exception 'Give a reason (at least 10 characters)' using errcode = '22023';
  end if;
  if (select count(*) from private.passkey_recoveries where requested_by = (select auth.uid()) and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many passkey resets today' using errcode = '54000';
  end if;
  delete from auth.mfa_factors f where f.user_id = p_user
     and (f.factor_type::text = 'webauthn' or (p_include_totp and f.factor_type::text = 'totp'));
  get diagnostics v_factors = row_count;
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_sessions = row_count;
  insert into private.passkey_recoveries (organisation_id, user_id, requested_by, reason, factors_removed, sessions_ended)
  values (p_org, p_user, (select auth.uid()), left(v_reason, 500), v_factors, v_sessions);
  insert into private.security_events (kind, key_prefix, detail)
  values ('passkey_recovery', left(encode(pg_catalog.sha256(convert_to(p_user::text, 'UTF8')), 'hex'), 12),
          jsonb_build_object('user_id', p_user, 'by', (select auth.uid()), 'organisation_id', p_org,
                             'factors_removed', v_factors, 'sessions_ended', v_sessions));
  return jsonb_build_object('factors_removed', v_factors, 'sessions_ended', v_sessions);
end $$;

create or replace function public.start_passkey_recovery(p_org uuid, p_user uuid, p_reason text, p_include_totp boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not private.has_permission(p_org, 'users.manage') then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organisation_memberships m where m.organisation_id = p_org and m.user_id = p_user and m.status = 'active') then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if private.platform_role_of(p_user) is not null then
    raise exception 'CareRoster platform staff are reset by the platform' using errcode = '42501';
  end if;
  v := private.do_passkey_recovery(p_org, p_user, p_reason, p_include_totp);
  insert into public.audit_logs (organisation_id, actor_user_id, action, entity_type, entity_id, changes, reason)
  values (p_org, (select auth.uid()), 'passkey_recovery', 'user', p_user, v, left(btrim(p_reason), 500));
  perform private.notify(p_org, p_user, 'security_notice', 'Your passkeys were reset',
    'An administrator reset your passkeys and signed you out everywhere. Sign in with your password and add a new passkey within 24 hours. If you didn''t ask for this, tell your administrator straight away.',
    'organisation', p_org);
  return v;
end $$;

-- For people no organisation administrator can help (for example the only
-- administrator). Found by sign-in email; superadmins only, always logged.
create or replace function public.platform_start_passkey_recovery(p_email text, p_reason text, p_include_totp boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_user uuid;
begin
  perform private.require_platform('platform_superadmin');
  select id into v_user from auth.users where lower(email) = lower(btrim(coalesce(p_email, '')));
  if v_user is null then
    raise exception 'No account uses that email address' using errcode = 'P0002';
  end if;
  v := private.do_passkey_recovery(null, v_user, p_reason, p_include_totp);
  perform private.platform_log('passkey_recovery', null, 'user', v_user::text, left(btrim(p_reason), 500), v);
  return v;
end $$;

create or replace function public.platform_set_passkey_policy(p_passkey_from timestamptz, p_step_up_minutes integer)
returns void language plpgsql security definer set search_path = '' as $$
declare s private.platform_security;
begin
  perform private.require_platform('platform_superadmin');
  select * into s from private.platform_security where id for update;
  perform private.check_passkey_date(p_passkey_from, s.passkey_from, 'The platform date');
  if p_step_up_minutes is null or p_step_up_minutes not between 5 and 60 then
    raise exception 'The confirmation window must be 5 to 60 minutes' using errcode = '22023';
  end if;
  update private.platform_security set passkey_from = p_passkey_from, step_up_minutes = p_step_up_minutes,
         updated_at = now(), updated_by = (select auth.uid()) where id;
  perform private.platform_log('passkey_policy_changed', null, 'platform', null, null,
    jsonb_build_object('passkey_from', jsonb_build_array(s.passkey_from, p_passkey_from),
                       'step_up_minutes', jsonb_build_array(s.step_up_minutes, p_step_up_minutes)));
end $$;

create or replace function public.platform_security_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('passkey_from', p.passkey_from, 'step_up_minutes', p.step_up_minutes, 'updated_at', p.updated_at)
  from private.platform_security p where p.id and private.is_platform_admin('platform_readonly_admin')
$$;

-- Platform "who am I": also says whether the platform now needs a passkey
-- (so the app can send the person to verify instead of failing every call).
create or replace function public.platform_whoami()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when r is null then null
              else jsonb_build_object('role', r, 'aal', private.session_aal(),
                                      'mfa_verified', private.session_aal() = 'aal2',
                                      'passkey_ok', private.platform_passkey_ok()) end
  from (select private.platform_role_of((select auth.uid())) as r) x
$$;

-- 12. Turn on the Data API check (Supabase only; the test database has no PostgREST)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute format('alter role authenticator set pgrst.db_pre_request = %L', 'public.pre_request_check');
    notify pgrst, 'reload config';
  end if;
end $$;

-- 13. Grants ------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.my_security_status()', 'public.my_security_overview()', 'public.record_account_security_event(text)',
    'public.set_passkey_policy(uuid, timestamptz, timestamptz)', 'public.org_passkey_coverage(uuid)',
    'public.start_passkey_recovery(uuid, uuid, text, boolean)', 'public.platform_start_passkey_recovery(text, text, boolean)',
    'public.platform_set_passkey_policy(timestamptz, integer)', 'public.platform_security_settings()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.pre_request_check() from public;
grant execute on function public.pre_request_check() to anon, authenticated, service_role;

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
revoke all on function private.support_session(uuid, boolean) from authenticated;
revoke all on function private.support_log(private.platform_support_sessions, text, jsonb, text) from authenticated;
revoke all on function private.notify_org_admins(uuid, text, text) from authenticated;
revoke all on function private.migration_batch(uuid, public.migration_batch_status[]) from authenticated;
revoke all on function private.migration_mark_duplicates(public.migration_batches) from authenticated;
revoke all on function private.migration_count(uuid) from authenticated;
revoke all on function private.migration_purge() from authenticated;
revoke all on function private.record_in_use(regclass, uuid) from authenticated;
revoke all on function private.doc_match_prepare(uuid) from authenticated;
revoke all on function private.doc_match_employee(text[], text, boolean) from authenticated;
revoke all on function private.doc_match_category(text[], text, boolean) from authenticated;
revoke all on function private.doc_evaluate(public.migration_batches, integer) from authenticated;
revoke all on function private.migration_set_mapping_rows(uuid, jsonb, jsonb) from authenticated;
revoke all on function private.migration_import_chunk_rows(uuid, integer) from authenticated;
revoke all on function private.complete_invitation(uuid, uuid) from public, anon, authenticated;
revoke all on function private.audit_evidence_immutable() from public, anon, authenticated;
revoke all on function private.do_passkey_recovery(uuid, uuid, text, boolean) from authenticated;
revoke all on function private.check_passkey_date(timestamptz, timestamptz, text) from authenticated;
