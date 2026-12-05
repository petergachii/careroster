-- =============================================================================
-- 1.2.1 — Just-in-time platform support access (Release B)
--
-- A platform administrator can look into one organisation only through a
-- support session:
--   * tied to one organisation, one platform admin and a written reason;
--   * read-only by default; write needs a second superadmin's approval;
--   * time-limited (15 minutes to 4 hours), revocable at once by the admin,
--     any superadmin, or the organisation itself, and expiring on its own;
--   * MFA (aal2) on every call, as for all platform functions.
--
-- It is NOT impersonation and changes no existing access rule. The admin keeps
-- their own identity and reads through dedicated functions that check the
-- session on every call and write every view and action to the append-only
-- platform audit log. Organisation administrators are notified when a session
-- opens and can see every session and what it looked at in Settings.
--
-- What support can see is deliberately limited: members, roles, locations,
-- employees (no contact details), rosters (no participant names), document
-- metadata (no files), the organisation's audit trail (actions, not changed
-- values) and settings. Participant records, sensitive participant
-- information, progress notes and files are never exposed here.
-- =============================================================================

create table private.platform_support_sessions (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references public.organisations(id) on delete cascade,
  platform_user_id  uuid not null references auth.users(id) on delete cascade,
  scope             text not null check (scope in ('read', 'write')),
  reason            text not null check (char_length(btrim(reason)) >= 15),
  minutes           integer not null check (minutes between 15 and 240),
  requested_at      timestamptz not null default now(),
  approved_by       uuid references auth.users(id) on delete set null,
  approved_at       timestamptz,
  starts_at         timestamptz,
  expires_at        timestamptz,
  revoked_at        timestamptz,
  revoked_by        uuid references auth.users(id) on delete set null,
  revoke_reason     text,
  check (scope = 'read' or approved_by is null or approved_by <> platform_user_id),
  check ((starts_at is null) = (expires_at is null))
);
create index platform_support_sessions_user_idx on private.platform_support_sessions (platform_user_id, expires_at);
create index platform_support_sessions_org_idx on private.platform_support_sessions (organisation_id, requested_at desc);

create or replace function private.support_status(s private.platform_support_sessions)
returns text language sql stable set search_path = '' as $$
  select case
    when s.revoked_at is not null then 'ended'
    when s.expires_at is null then case when s.requested_at < now() - interval '24 hours' then 'expired' else 'pending_approval' end
    when now() >= s.expires_at then 'expired'
    else 'active' end
$$;

-- The caller's own active session, or an error. Every support read and action
-- goes through here.
create or replace function private.support_session(p_session uuid, p_write boolean default false)
returns private.platform_support_sessions language plpgsql stable security definer set search_path = '' as $$
declare s private.platform_support_sessions;
begin
  perform private.require_platform('platform_support_admin');
  select * into s from private.platform_support_sessions
   where id = p_session and platform_user_id = (select auth.uid());
  if not found or private.support_status(s) <> 'active' then
    raise exception 'SUPPORT_SESSION_INACTIVE' using errcode = '42501', hint = 'Start a new support session.';
  end if;
  if p_write and s.scope <> 'write' then
    raise exception 'This support session is read-only' using errcode = '42501';
  end if;
  return s;
end $$;

create or replace function private.support_log(s private.platform_support_sessions, p_action text, p_metadata jsonb default '{}'::jsonb, p_reason text default null)
returns void language sql security definer set search_path = '' as $$
  select private.platform_log(p_action, s.organisation_id, 'support_session', s.id::text, coalesce(p_reason, s.reason),
                              coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('scope', s.scope))
$$;

-- Tell the organisation's administrators (in-app notification).
create or replace function private.notify_org_admins(p_org uuid, p_title text, p_body text)
returns void language sql security definer set search_path = '' as $$
  select private.notify(p_org, m.user_id, 'platform_support', p_title, p_body, 'platform_support', null)
  from public.organisation_memberships m
  where m.organisation_id = p_org and m.status = 'active' and m.role = 'administrator'
$$;

-- ---------------------------------------------------------------------------
-- Session lifecycle
-- ---------------------------------------------------------------------------
create or replace function public.platform_support_start(p_org uuid, p_scope text, p_reason text, p_minutes integer default 60)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_reason text := btrim(coalesce(p_reason, '')); v_name text; s private.platform_support_sessions;
begin
  perform private.require_platform('platform_support_admin');
  if p_scope not in ('read', 'write') then raise exception 'Choose read-only or write access' using errcode = '22023'; end if;
  if char_length(v_reason) < 15 then raise exception 'Describe why you need access (at least 15 characters)' using errcode = '22023'; end if;
  if p_minutes is null or p_minutes not between 15 and 240 then raise exception 'Sessions last between 15 minutes and 4 hours' using errcode = '22023'; end if;
  select coalesce(trading_name, legal_name) into v_name from public.organisations where id = p_org;
  if v_name is null then raise exception 'Organisation not found' using errcode = 'P0002'; end if;
  if exists (select 1 from private.platform_support_sessions x
             where x.organisation_id = p_org and x.platform_user_id = (select auth.uid())
               and private.support_status(x) in ('active', 'pending_approval')) then
    raise exception 'You already have an open or pending session for this organisation' using errcode = 'P0001';
  end if;

  insert into private.platform_support_sessions (organisation_id, platform_user_id, scope, reason, minutes, starts_at, expires_at)
  values (p_org, (select auth.uid()), p_scope, v_reason, p_minutes,
          case when p_scope = 'read' then now() end,
          case when p_scope = 'read' then now() + make_interval(mins => p_minutes) end)
  returning * into s;
  v_id := s.id;

  if p_scope = 'read' then
    perform private.support_log(s, 'support_session_started', jsonb_build_object('minutes', p_minutes));
    perform private.notify_org_admins(p_org, 'CareRoster support opened read-only access',
      'Reason: ' || v_reason || '. Ends by ' || to_char(s.expires_at at time zone 'Australia/Sydney', 'DD/MM/YYYY HH24:MI') || ' (Sydney). See Settings → Platform support access.');
  else
    perform private.support_log(s, 'support_write_requested', jsonb_build_object('minutes', p_minutes));
  end if;
  return v_id;
end $$;

create or replace function public.platform_support_approve(p_session uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s private.platform_support_sessions;
begin
  perform private.require_platform('platform_superadmin');
  select * into s from private.platform_support_sessions where id = p_session for update;
  if not found then raise exception 'Support session not found' using errcode = 'P0002'; end if;
  if s.platform_user_id = (select auth.uid()) then
    raise exception 'Another superadmin must approve your write access' using errcode = '42501';
  end if;
  if private.support_status(s) <> 'pending_approval' then
    raise exception 'This request is no longer waiting for approval' using errcode = 'P0001';
  end if;
  update private.platform_support_sessions
     set approved_by = (select auth.uid()), approved_at = now(), starts_at = now(), expires_at = now() + make_interval(mins => s.minutes)
   where id = p_session returning * into s;
  perform private.platform_log('support_write_approved', s.organisation_id, 'support_session', s.id::text, s.reason,
                               jsonb_build_object('minutes', s.minutes, 'requested_by', (select email from auth.users where id = s.platform_user_id)));
  perform private.notify_org_admins(s.organisation_id, 'CareRoster support was approved to make changes',
    'Reason: ' || s.reason || '. Ends by ' || to_char(s.expires_at at time zone 'Australia/Sydney', 'DD/MM/YYYY HH24:MI') || ' (Sydney). See Settings → Platform support access.');
end $$;

-- End a session: the admin who opened it or any superadmin.
create or replace function public.platform_support_end(p_session uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s private.platform_support_sessions; v_role public.platform_role;
begin
  v_role := private.require_platform('platform_support_admin');
  select * into s from private.platform_support_sessions where id = p_session for update;
  if not found or (s.platform_user_id <> (select auth.uid()) and v_role <> 'platform_superadmin') then
    raise exception 'Support session not found' using errcode = 'P0002';
  end if;
  if private.support_status(s) not in ('active', 'pending_approval') then return; end if;
  update private.platform_support_sessions
     set revoked_at = now(), revoked_by = (select auth.uid()), revoke_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = p_session;
  perform private.platform_log('support_session_ended', s.organisation_id, 'support_session', s.id::text,
                               coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Ended by platform'), jsonb_build_object('scope', s.scope));
end $$;

create or replace function public.platform_support_sessions(p_org uuid default null)
returns table (id uuid, organisation_id uuid, organisation text, requested_by text, requested_by_me boolean, scope text, reason text,
               minutes int, requested_at timestamptz, approved_by text, starts_at timestamptz, expires_at timestamptz,
               ended_at timestamptz, status text, views bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform('platform_support_admin');
  return query
  select s.id, s.organisation_id, (select coalesce(o.trading_name, o.legal_name) from public.organisations o where o.id = s.organisation_id),
         (select u.email::text from auth.users u where u.id = s.platform_user_id), s.platform_user_id = (select auth.uid()),
         s.scope, s.reason, s.minutes, s.requested_at,
         (select u.email::text from auth.users u where u.id = s.approved_by), s.starts_at, s.expires_at, s.revoked_at,
         private.support_status(s),
         (select count(*) from private.platform_audit_events e where e.target_type = 'support_session' and e.target_id = s.id::text and e.action like 'support_view%')
  from private.platform_support_sessions s
  where p_org is null or s.organisation_id = p_org
  order by s.requested_at desc
  limit 200;
end $$;

-- ---------------------------------------------------------------------------
-- What support can see (read-only, every call logged)
-- ---------------------------------------------------------------------------
create or replace function public.platform_support_view(p_session uuid, p_section text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s private.platform_support_sessions; v_org uuid; v_tz text; v jsonb;
begin
  s := private.support_session(p_session);
  v_org := s.organisation_id;
  select timezone into v_tz from public.organisations where id = v_org;

  if p_section = 'overview' then
    select jsonb_build_object(
      'name', coalesce(o.trading_name, o.legal_name), 'legal_name', o.legal_name, 'abn', o.abn, 'timezone', o.timezone,
      'plan', o.plan, 'state', o.state, 'settings', o.settings,
      'counts', jsonb_build_object(
        'members', (select count(*) from public.organisation_memberships m where m.organisation_id = v_org and m.status in ('active', 'org_suspended')),
        'employees', (select count(*) from public.employees e where e.organisation_id = v_org and e.status <> 'inactive'),
        'participants', (select count(*) from public.participants p where p.organisation_id = v_org and p.archived_at is null),
        'locations', (select count(*) from public.service_locations l where l.organisation_id = v_org),
        'pending_invitations', (select count(*) from public.invitations i where i.organisation_id = v_org and i.accepted_at is null and i.revoked_at is null and i.expires_at > now())),
      'document_categories', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'required', c.required, 'blocks_rostering', c.blocks_rostering, 'active', c.active) order by c.name), '[]'::jsonb)
                              from public.document_categories c where c.organisation_id = v_org))
      into v from public.organisations o where o.id = v_org;
  elsif p_section = 'members' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'membership_id', m.id, 'email', u.email, 'name', p.full_name, 'role', r.name, 'role_id', r.id, 'system_role', r.system_key,
      'status', m.status, 'all_locations', m.scope_all, 'joined', m.created_at, 'last_sign_in', u.last_sign_in_at) order by r.name, u.email), '[]'::jsonb)
    into v
    from public.organisation_memberships m
    join auth.users u on u.id = m.user_id
    left join public.user_profiles p on p.id = m.user_id
    left join public.roles r on r.id = m.role_id
    where m.organisation_id = v_org;
  elsif p_section = 'roles' then
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'system_role', r.system_key, 'base', r.base_role, 'active', r.active,
      'permissions', (select coalesce(jsonb_agg(rp.permission_key order by rp.permission_key), '[]'::jsonb) from public.role_permissions rp where rp.role_id = r.id),
      'members', (select count(*) from public.organisation_memberships m where m.role_id = r.id and m.status in ('active', 'org_suspended'))) order by r.name), '[]'::jsonb)
    into v from public.roles r where r.organisation_id = v_org;
  elsif p_section = 'locations' then
    select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'kind', l.kind, 'suburb', l.suburb, 'active', l.active) order by l.name), '[]'::jsonb)
    into v from public.service_locations l where l.organisation_id = v_org;
  elsif p_section = 'employees' then
    -- No contact details, addresses, dates of birth or emergency contacts.
    select coalesce(jsonb_agg(jsonb_build_object('name', e.first_name || ' ' || e.last_name, 'status', e.status,
      'screening', e.ndis_screening_status, 'screening_expiry', e.ndis_screening_expiry, 'has_login', e.user_id is not null,
      'created', e.created_at) order by e.last_name, e.first_name), '[]'::jsonb)
    into v from public.employees e where e.organisation_id = v_org;
  elsif p_section = 'shifts' then
    -- The next 14 days. Titles, times, houses and staffing only: no participant names.
    select jsonb_build_object(
      'by_status', (select coalesce(jsonb_object_agg(st, n), '{}'::jsonb) from (
          select sh.status::text st, count(*) n from public.shifts sh
          where sh.organisation_id = v_org and sh.starts_at >= now() and sh.starts_at < now() + interval '14 days' group by 1) x),
      'shifts', (select coalesce(jsonb_agg(row_to_json(x) order by x.starts_at), '[]'::jsonb) from (
          select sh.title, sh.starts_at, sh.ends_at, sh.status, l.name as location, sh.required_workers,
                 (select count(*) from public.shift_assignments a where a.shift_id = sh.id and a.status in ('assigned', 'accepted')) as assigned
          from public.shifts sh left join public.service_locations l on l.id = sh.service_location_id
          where sh.organisation_id = v_org and sh.starts_at >= now() and sh.starts_at < now() + interval '14 days'
          order by sh.starts_at limit 300) x))
    into v;
  elsif p_section = 'documents' then
    -- Metadata only; files are never available to support.
    select coalesce(jsonb_agg(jsonb_build_object('employee', e.first_name || ' ' || e.last_name, 'category', c.name, 'status', d.status,
      'expires_on', d.expires_on, 'uploaded', d.created_at) order by d.created_at desc), '[]'::jsonb)
    into v
    from (select * from public.employee_documents where organisation_id = v_org order by created_at desc limit 300) d
    join public.employees e on e.id = d.employee_id
    join public.document_categories c on c.id = d.category_id;
  elsif p_section = 'audit' then
    -- What happened and who did it; the changed values themselves are not shown.
    select coalesce(jsonb_agg(jsonb_build_object('at', a.created_at, 'actor', u.email, 'action', a.action, 'entity', a.entity_type, 'reason', a.reason) order by a.created_at desc), '[]'::jsonb)
    into v
    from (select * from public.audit_logs where organisation_id = v_org order by created_at desc limit 100) a
    left join auth.users u on u.id = a.actor_user_id;
  else
    raise exception 'Unknown section' using errcode = '22023';
  end if;

  perform private.support_log(s, 'support_view', jsonb_build_object('section', p_section));
  return coalesce(v, '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- The one write action: fix a member's role (e.g. the only administrator left
-- and someone else must take over). Needs an approved write session.
-- ---------------------------------------------------------------------------
create or replace function public.platform_support_assign_role(p_session uuid, p_membership uuid, p_role uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s private.platform_support_sessions; m public.organisation_memberships; r public.roles; v_reason text := btrim(coalesce(p_reason, '')); v_email text;
begin
  s := private.support_session(p_session, true);
  if char_length(v_reason) < 10 then raise exception 'Give a reason (at least 10 characters)' using errcode = '22023'; end if;
  select * into m from public.organisation_memberships where id = p_membership and organisation_id = s.organisation_id for update;
  if not found then raise exception 'Member not found' using errcode = 'P0002'; end if;
  select * into r from public.roles where id = p_role and organisation_id = s.organisation_id;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  select email into v_email from auth.users where id = m.user_id;
  perform set_config('app.audit_reason', 'CareRoster support: ' || v_reason, true);
  update public.organisation_memberships set role_id = p_role where id = p_membership;
  perform private.support_log(s, 'support_role_changed',
    jsonb_build_object('member', v_email, 'role', r.name, 'membership_id', p_membership), v_reason);
  perform private.notify_org_admins(s.organisation_id, 'CareRoster support changed a role',
    v_email || ' is now ' || r.name || '. Reason: ' || v_reason || '.');
end $$;

-- ---------------------------------------------------------------------------
-- The organisation's own view of support access
-- ---------------------------------------------------------------------------
create or replace function public.organisation_support_sessions(p_org uuid)
returns table (id uuid, requested_by text, scope text, reason text, requested_at timestamptz, approved_by text, starts_at timestamptz,
               expires_at timestamptz, ended_at timestamptz, status text, activity jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_permission(p_org, array['audit.view', 'users.manage']) then
    raise exception 'You do not have permission to view platform support access' using errcode = '42501';
  end if;
  return query
  select s.id, (select u.email::text from auth.users u where u.id = s.platform_user_id), s.scope, s.reason, s.requested_at,
         (select u.email::text from auth.users u where u.id = s.approved_by), s.starts_at, s.expires_at, s.revoked_at,
         private.support_status(s),
         (select coalesce(jsonb_agg(jsonb_build_object('at', e.created_at, 'action', e.action, 'section', e.metadata ->> 'section',
                    'detail', e.metadata - 'scope' - 'section' - 'membership_id', 'reason', case when e.action = 'support_role_changed' then e.reason end) order by e.id), '[]'::jsonb)
            from private.platform_audit_events e where e.target_type = 'support_session' and e.target_id = s.id::text)
  from private.platform_support_sessions s
  where s.organisation_id = p_org and (s.starts_at is not null or s.revoked_at is null)
  order by s.requested_at desc;
end $$;

-- The organisation can end support access immediately.
create or replace function public.organisation_end_support_session(p_session uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s private.platform_support_sessions; v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into s from private.platform_support_sessions where id = p_session for update;
  if not found or not private.has_permission(s.organisation_id, 'users.manage') then
    raise exception 'Support session not found' using errcode = 'P0002';
  end if;
  if private.support_status(s) not in ('active', 'pending_approval') then return; end if;
  update private.platform_support_sessions set revoked_at = now(), revoked_by = (select auth.uid()),
         revoke_reason = coalesce(nullif(v_reason, ''), 'Ended by the organisation') where id = p_session;
  insert into private.platform_audit_events (actor_user_id, actor_email, organisation_id, action, target_type, target_id, reason)
  values ((select auth.uid()), (select email from auth.users where id = (select auth.uid())), s.organisation_id,
          'support_session_ended_by_organisation', 'support_session', s.id::text, coalesce(nullif(v_reason, ''), 'Ended by the organisation'));
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on table private.platform_support_sessions from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.platform_support_start(uuid, text, text, integer)', 'public.platform_support_approve(uuid)',
    'public.platform_support_end(uuid, text)', 'public.platform_support_sessions(uuid)',
    'public.platform_support_view(uuid, text)', 'public.platform_support_assign_role(uuid, uuid, uuid, text)',
    'public.organisation_support_sessions(uuid)', 'public.organisation_end_support_session(uuid, text)']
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
revoke all on function private.support_session(uuid, boolean) from authenticated;
revoke all on function private.support_log(private.platform_support_sessions, text, jsonb, text) from authenticated;
revoke all on function private.notify_org_admins(uuid, text, text) from authenticated;
