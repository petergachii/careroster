-- =============================================================================
-- 1.1.0 — Custom roles and permissions
--
-- Replaces the three fixed role checks (is_admin / is_manager / can_manage)
-- in access rules and database functions with named permissions held through
-- a role. Every organisation gets three system roles that reproduce the old
-- behaviour exactly; organisations can then add their own roles.
--
-- Additive and backward compatible:
--   * organisation_memberships.role (enum) and invitations.role stay and are
--     kept in step with the role's base_role, so code that still reads or
--     writes the enum keeps working.
--   * Old helper functions are left in place (unused by policies afterwards).
--   * No data is removed.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Permission catalogue (global, read-only to users)
-- ---------------------------------------------------------------------------
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module       text not null,
  label        text not null,
  description  text not null,
  sensitive    boolean not null default false,
  self_service boolean not null default false,
  sort         int not null
);
alter table public.permissions enable row level security;
create policy perm_select on public.permissions for select to authenticated using (true);
grant select on public.permissions to authenticated;

insert into public.permissions (key, module, label, description, sensitive, self_service, sort) values
  ('shifts.view_all',            'Rostering',     'View the roster',                'See every shift, its participants, assignments, internal notes, recurrence and timeline.', false, false, 10),
  ('shifts.manage',              'Rostering',     'Create and edit shifts',         'Create, edit, reschedule and cancel shifts.', false, false, 11),
  ('shifts.allocate',            'Rostering',     'Allocate workers',               'Offer and assign shifts to workers, see suggested workers and remove assignments.', false, false, 12),
  ('shifts.override_conflicts',  'Rostering',     'Override conflicts',             'Assign a worker or reschedule a shift despite a hard conflict (overlap, leave, missing credential).', true, false, 13),
  ('shifts.respond',             'Rostering',     'Use the worker app',             'See My shifts and respond to offers. The database still limits them to shifts assigned to them.', false, true, 14),
  ('participants.view',          'Participants',  'View participants',              'See participant profiles, contacts, preferred workers and service locations.', false, false, 20),
  ('participants.manage',        'Participants',  'Manage participants',            'Create and edit participants, their contacts, alerts, goals and locations.', false, false, 21),
  ('participants.view_sensitive','Participants',  'View sensitive information',     'See health, risk, behaviour and support information, alerts and goals.', true, false, 22),
  ('employees.view',             'Workforce',     'View employees',                 'See employee records, qualifications, certifications and locations.', false, false, 30),
  ('employees.manage',           'Workforce',     'Manage employees',               'Create and edit employees, their credentials, locations and standing availability.', false, false, 31),
  ('availability.view_all',      'Workforce',     'View everyone''s availability',  'See availability and leave for all employees.', false, false, 32),
  ('availability.manage_own',    'Workforce',     'Manage own availability',        'Show the self-service availability screen. People can only ever edit their own records.', false, true, 33),
  ('leave.approve',              'Workforce',     'Approve leave',                  'Record, approve and decline leave and unavailability for anyone.', false, false, 34),
  ('attendance.view_all',        'Attendance',    'View attendance',                'See clock-in and clock-out records, corrections and exceptions for every shift.', false, false, 40),
  ('attendance.manage',          'Attendance',    'Manage attendance',              'Correct attendance, record and resolve exceptions, and complete checklist items for others.', true, false, 41),
  ('checklists.view_results',    'Checklists',    'View checklist results',         'See completed shift checklists and templates.', false, false, 50),
  ('checklists.manage',          'Checklists',    'Manage checklist templates',     'Create and edit checklist templates.', false, false, 51),
  ('notes.view_all',             'Progress notes','View all progress notes',        'Read every progress note, amendment and its history.', true, false, 60),
  ('notes.review',               'Progress notes','Review progress notes',          'Return, approve and amend submitted progress notes.', true, false, 61),
  ('organisation.update',        'Organisation',  'Edit organisation details',      'Change the organisation name, ABN, contact details and logo.', false, false, 70),
  ('settings.manage',            'Organisation',  'Manage configuration',           'Support types, locations, note sections and attendance and note settings.', false, false, 71),
  ('users.manage',               'Organisation',  'Manage users',                   'Invite people, change their role and suspend or restore access.', true, false, 72),
  ('roles.manage',               'Organisation',  'Manage roles',                   'Create roles and change which permissions they hold.', true, false, 73),
  ('audit.view',                 'Organisation',  'View the audit log',             'Read the record of changes made in this organisation.', true, false, 74);

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
create table public.roles (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  name            text not null check (char_length(btrim(name)) between 2 and 60),
  description     text check (description is null or char_length(description) <= 300),
  -- Which experience the role gets: the manager workspace or the worker app.
  -- Only system roles may use 'administrator'.
  base_role       public.org_role not null,
  system_key      text check (system_key in ('administrator','coordinator','support_worker')),
  active          boolean not null default true,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, system_key),
  check (system_key is not null or base_role <> 'administrator'),
  check (system_key is null or system_key = base_role::text)
);
create unique index roles_org_name_key on public.roles (organisation_id, lower(btrim(name)));

create table public.role_permissions (
  organisation_id uuid not null,
  role_id         uuid not null,
  permission_key  text not null references public.permissions(key) on delete cascade,
  primary key (role_id, permission_key),
  foreign key (organisation_id, role_id) references public.roles (organisation_id, id) on delete cascade
);
create index role_permissions_org_idx on public.role_permissions (organisation_id);
create index role_permissions_key_idx on public.role_permissions (permission_key);

create table public.role_change_events (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  role_id         uuid not null,
  actor_id        uuid references auth.users(id) on delete set null,
  action          text not null check (action in ('created','renamed','permissions_changed','deactivated','reactivated')),
  added           text[] not null default '{}',
  removed         text[] not null default '{}',
  details         jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  foreign key (organisation_id, role_id) references public.roles (organisation_id, id) on delete cascade
);
create index role_change_events_role_idx on public.role_change_events (role_id, created_at desc);
create index role_change_events_org_idx on public.role_change_events (organisation_id);
create index role_change_events_actor_idx on public.role_change_events (actor_id) where actor_id is not null;
create index roles_created_by_idx on public.roles (created_by) where created_by is not null;

create trigger set_updated_at before update on public.roles
  for each row execute function private.set_updated_at();

alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.role_change_events enable row level security;

create or replace function private.my_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select organisation_id from public.organisation_memberships
  where user_id = (select auth.uid()) and status = 'active';
$$;

-- Members can see their organisation's roles and what they grant (needed to
-- build their own menus). Writes go through the RPCs below only.
create policy roles_select on public.roles for select to authenticated
  using (organisation_id in (select private.my_org_ids()));
create policy rp_select on public.role_permissions for select to authenticated
  using (organisation_id in (select private.my_org_ids()));
grant select on public.roles, public.role_permissions to authenticated;

-- ---------------------------------------------------------------------------
-- Membership and invitation link to a role
-- ---------------------------------------------------------------------------
alter table public.organisation_memberships add column role_id uuid;
alter table public.invitations add column role_id uuid;

-- ---------------------------------------------------------------------------
-- Permission helpers (SECURITY DEFINER, empty search_path)
-- ---------------------------------------------------------------------------

-- True when the signed-in user's active membership in p_org holds an active
-- role that grants p_key.
create or replace function private.has_permission(p_org uuid, p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.organisation_memberships m
    join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
    join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
    where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active'
  );
$$;

create or replace function private.has_any_permission(p_org uuid, p_keys text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.organisation_memberships m
    join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
    join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = any (p_keys)
    where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active'
  );
$$;

-- Set-based form for SELECT policies: organisations where the user holds p_key.
create or replace function private.orgs_with_permission(p_key text)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.organisation_id
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
  join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
  where m.user_id = (select auth.uid()) and m.status = 'active';
$$;

-- The signed-in user's permission keys in p_org (used by the app).
create or replace function private.my_permissions(p_org uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select rp.permission_key
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
  join public.role_permissions rp on rp.role_id = r.id
  where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active';
$$;

create or replace function private.my_system_role(p_org uuid)
returns text language sql stable security definer set search_path = '' as $$
  select r.system_key
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id
  where m.organisation_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active';
$$;

-- Permissions the signed-in user may hand out: their own, every permission
-- for an Administrator, and the self-service ones (which only ever reach the
-- holder's own records, so give no power over anyone else).
create or replace function private.my_grantable_permissions(p_org uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select key from public.permissions where self_service or private.my_system_role(p_org) = 'administrator'
  union
  select private.my_permissions(p_org);
$$;

-- Can the signed-in user hand out (or take away) p_role? They must hold every
-- permission the role grants; the Administrator role needs an Administrator.
create or replace function private.can_grant_role(p_org uuid, p_role uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_key text;
begin
  select system_key into v_key from public.roles where id = p_role and organisation_id = p_org;
  if not found then return false; end if;
  if v_key = 'administrator' then
    return coalesce(private.my_system_role(p_org) = 'administrator', false);
  end if;
  return not exists (
    select 1 from public.role_permissions rp
    where rp.role_id = p_role
      and rp.permission_key not in (select private.my_grantable_permissions(p_org))
  );
end $$;

-- ---------------------------------------------------------------------------
-- System roles: seeded for every organisation
-- ---------------------------------------------------------------------------
create or replace function private.seed_system_roles(p_org uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.roles (organisation_id, name, description, base_role, system_key)
  values
    (p_org, 'Administrator', 'Full access to everything in this organisation. Cannot be edited.', 'administrator', 'administrator'),
    (p_org, 'Rostering coordinator', 'Runs the roster and day-to-day operations.', 'coordinator', 'coordinator'),
    (p_org, 'Support worker', 'Works shifts through the worker app.', 'support_worker', 'support_worker')
  on conflict (organisation_id, system_key) do nothing;

  -- Administrator: everything except the worker-app switch (as before).
  select id into v_id from public.roles where organisation_id = p_org and system_key = 'administrator';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, key from public.permissions where key <> 'shifts.respond'
  on conflict do nothing;

  select id into v_id from public.roles where organisation_id = p_org and system_key = 'coordinator';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(array[
    'shifts.view_all','shifts.manage','shifts.allocate',
    'participants.view','participants.manage','participants.view_sensitive',
    'employees.view','availability.view_all','leave.approve',
    'attendance.view_all','attendance.manage','checklists.view_results',
    'notes.view_all','notes.review']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;

  select id into v_id from public.roles where organisation_id = p_org and system_key = 'support_worker';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(array['shifts.respond','availability.manage_own']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;
end $$;

create or replace function private.on_organisation_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_system_roles(new.id);
  perform private.seed_support_types(new.id);
  perform private.seed_note_sections(new.id);
  return new;
end $$;

select private.seed_system_roles(id) from public.organisations;

-- Backfill: every existing membership and invitation gets its system role.
update public.organisation_memberships m set role_id = r.id
  from public.roles r
 where r.organisation_id = m.organisation_id and r.system_key = m.role::text and m.role_id is null;
update public.invitations i set role_id = r.id
  from public.roles r
 where r.organisation_id = i.organisation_id and r.system_key = i.role::text and i.role_id is null;

alter table public.organisation_memberships alter column role_id set not null;
alter table public.organisation_memberships
  add constraint organisation_memberships_role_fk foreign key (organisation_id, role_id)
  references public.roles (organisation_id, id);
create index organisation_memberships_role_idx on public.organisation_memberships (role_id);

alter table public.invitations alter column role_id set not null;
alter table public.invitations
  add constraint invitations_role_fk foreign key (organisation_id, role_id)
  references public.roles (organisation_id, id);
create index invitations_role_idx on public.invitations (role_id);

-- ---------------------------------------------------------------------------
-- Keep role_id and the legacy role enum in step, and stop privilege escalation
-- through direct table writes.
-- ---------------------------------------------------------------------------
create or replace function private.sync_member_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.roles;
  v_checked boolean;
begin
  if tg_op = 'DELETE' then
    if (select auth.uid()) is not null
       and exists (select 1 from public.organisation_memberships
                   where organisation_id = old.organisation_id and user_id = (select auth.uid()) and status = 'active')
       and old.user_id <> (select auth.uid())
       and not private.can_grant_role(old.organisation_id, old.role_id) then
      raise exception 'You cannot remove someone whose access is greater than yours' using errcode = '42501';
    end if;
    return old;
  end if;

  -- Legacy writes that change only the enum map onto the matching system role.
  if new.role_id is null
     or (tg_op = 'UPDATE' and new.role is distinct from old.role and new.role_id is not distinct from old.role_id) then
    select id into new.role_id from public.roles
     where organisation_id = new.organisation_id and system_key = new.role::text;
  end if;

  select * into r from public.roles where id = new.role_id and organisation_id = new.organisation_id;
  if not found then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  if not r.active and (tg_op = 'INSERT' or new.role_id is distinct from old.role_id) then
    raise exception 'That role is deactivated' using errcode = 'P0001';
  end if;
  new.role := r.base_role;

  -- Escalation guard. Applies to signed-in members of this organisation
  -- changing someone's role or status. Creating an organisation and accepting
  -- an invitation (checked when it was created) are not member actions.
  v_checked := (select auth.uid()) is not null
    and coalesce(current_setting('app.role_grant', true), '') <> 'invitation'
    and exists (select 1 from public.organisation_memberships
                where organisation_id = new.organisation_id and user_id = (select auth.uid()) and status = 'active');
  if v_checked then
    if tg_op = 'UPDATE' and old.user_id <> (select auth.uid())
       and (new.role_id is distinct from old.role_id or new.status is distinct from old.status)
       and not private.can_grant_role(old.organisation_id, old.role_id) then
      raise exception 'You cannot change the access of someone whose access is greater than yours' using errcode = '42501';
    end if;
    if (tg_op = 'INSERT' or new.role_id is distinct from old.role_id)
       and not private.can_grant_role(new.organisation_id, new.role_id) then
      raise exception 'You can only give people a role whose permissions you hold yourself' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger sync_member_role before insert or update or delete on public.organisation_memberships
  for each row execute function private.sync_member_role();

create or replace function private.sync_invitation_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.roles;
begin
  if new.role_id is null
     or (tg_op = 'UPDATE' and new.role is distinct from old.role and new.role_id is not distinct from old.role_id) then
    select id into new.role_id from public.roles
     where organisation_id = new.organisation_id and system_key = new.role::text;
  end if;
  select * into r from public.roles where id = new.role_id and organisation_id = new.organisation_id;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  new.role := r.base_role;
  return new;
end $$;

create trigger sync_invitation_role before insert or update of role, role_id on public.invitations
  for each row execute function private.sync_invitation_role();

-- ---------------------------------------------------------------------------
-- Role management RPCs
-- ---------------------------------------------------------------------------
create or replace function private.log_role_event(
  p_org uuid, p_role uuid, p_action text, p_added text[] default '{}', p_removed text[] default '{}', p_details jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.role_change_events (organisation_id, role_id, actor_id, action, added, removed, details)
  values (p_org, p_role, (select auth.uid()), p_action, coalesce(p_added, '{}'), coalesce(p_removed, '{}'), coalesce(p_details, '{}'));
$$;

create or replace function public.create_role(
  p_org uuid, p_name text, p_description text default null,
  p_base_role public.org_role default 'coordinator', p_copy_from uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_keys text[] := '{}';
begin
  if not private.has_permission(p_org, 'roles.manage') then
    raise exception 'You do not have permission to manage roles' using errcode = '42501';
  end if;
  if p_base_role = 'administrator' then
    raise exception 'Custom roles use either the manager workspace or the worker app' using errcode = '22023';
  end if;
  if p_copy_from is not null then
    if not exists (select 1 from public.roles where id = p_copy_from and organisation_id = p_org) then
      raise exception 'Role not found' using errcode = 'P0002';
    end if;
    select coalesce(array_agg(permission_key order by permission_key), '{}') into v_keys
      from public.role_permissions where role_id = p_copy_from;
    if exists (select 1 from unnest(v_keys) k where k not in (select private.my_grantable_permissions(p_org))) then
      raise exception 'You can only copy a role whose permissions you hold yourself' using errcode = '42501';
    end if;
  end if;

  begin
    insert into public.roles (organisation_id, name, description, base_role, created_by)
    values (p_org, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), p_base_role, (select auth.uid()))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'A role with that name already exists' using errcode = '23505';
  end;

  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(v_keys) k;

  perform private.log_role_event(p_org, v_id, 'created', v_keys, '{}',
    jsonb_build_object('name', btrim(p_name), 'copied_from', p_copy_from));
  return v_id;
end $$;

create or replace function public.update_role(p_role uuid, p_name text, p_description text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.roles;
begin
  select * into r from public.roles where id = p_role for update;
  if not found or not private.has_permission(r.organisation_id, 'roles.manage') then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  if r.system_key is not null and btrim(p_name) <> r.name then
    raise exception 'Built-in roles cannot be renamed' using errcode = 'P0001';
  end if;
  if r.system_key = 'administrator' then
    raise exception 'The Administrator role cannot be edited' using errcode = 'P0001';
  end if;
  begin
    update public.roles set name = btrim(p_name), description = nullif(btrim(coalesce(p_description, '')), '')
     where id = p_role;
  exception when unique_violation then
    raise exception 'A role with that name already exists' using errcode = '23505';
  end;
  if btrim(p_name) <> r.name then
    perform private.log_role_event(r.organisation_id, p_role, 'renamed', '{}', '{}',
      jsonb_build_object('from', r.name, 'to', btrim(p_name)));
  end if;
end $$;

create or replace function public.set_role_active(p_role uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.roles;
begin
  select * into r from public.roles where id = p_role for update;
  if not found or not private.has_permission(r.organisation_id, 'roles.manage') then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  if r.system_key is not null then
    raise exception 'Built-in roles cannot be deactivated' using errcode = 'P0001';
  end if;
  if r.active = p_active then return; end if;
  if not p_active then
    if exists (select 1 from public.organisation_memberships where role_id = p_role and status = 'active') then
      raise exception 'Move everyone off this role before deactivating it' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.invitations where role_id = p_role and accepted_at is null and revoked_at is null and expires_at > now()) then
      raise exception 'Revoke the open invitations for this role before deactivating it' using errcode = 'P0001';
    end if;
  end if;
  update public.roles set active = p_active where id = p_role;
  perform private.log_role_event(r.organisation_id, p_role, case when p_active then 'reactivated' else 'deactivated' end);
end $$;

-- Replaces the whole permission set of a role. The caller must hold every
-- permission they add or remove, cannot edit the role they hold themselves,
-- and nobody can edit the Administrator role.
create or replace function public.set_role_permissions(p_role uuid, p_keys text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.roles;
  v_new text[];
  v_old text[];
  v_added text[];
  v_removed text[];
begin
  select * into r from public.roles where id = p_role for update;
  if not found or not private.has_permission(r.organisation_id, 'roles.manage') then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  if r.system_key = 'administrator' then
    raise exception 'The Administrator role cannot be edited' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.organisation_memberships
             where organisation_id = r.organisation_id and user_id = (select auth.uid()) and role_id = p_role) then
    raise exception 'You cannot change the permissions of your own role. Ask another administrator.' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct k order by k), '{}') into v_new from unnest(coalesce(p_keys, '{}')) k;
  if exists (select 1 from unnest(v_new) k where k not in (select key from public.permissions)) then
    raise exception 'Unknown permission' using errcode = '22023';
  end if;
  select coalesce(array_agg(permission_key order by permission_key), '{}') into v_old
    from public.role_permissions where role_id = p_role;

  select coalesce(array_agg(k order by k), '{}') into v_added from unnest(v_new) k where k <> all (v_old);
  select coalesce(array_agg(k order by k), '{}') into v_removed from unnest(v_old) k where k <> all (v_new);

  if exists (select 1 from unnest(v_added || v_removed) k where k not in (select private.my_grantable_permissions(r.organisation_id))) then
    raise exception 'You can only grant or remove permissions you hold yourself' using errcode = '42501';
  end if;

  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object('added', v_added, 'removed', v_removed);
  end if;

  delete from public.role_permissions where role_id = p_role and permission_key = any (v_removed);
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select r.organisation_id, p_role, k from unnest(v_added) k;
  update public.roles set updated_at = now() where id = p_role;

  perform private.log_role_event(r.organisation_id, p_role, 'permissions_changed', v_added, v_removed);
  return jsonb_build_object('added', v_added, 'removed', v_removed);
end $$;

create or replace function public.assign_member_role(p_membership uuid, p_role uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.organisation_memberships;
begin
  select * into m from public.organisation_memberships where id = p_membership for update;
  if not found or not private.has_permission(m.organisation_id, 'users.manage') then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.roles where id = p_role and organisation_id = m.organisation_id) then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  if m.user_id = (select auth.uid()) then
    raise exception 'You cannot change your own role' using errcode = '42501';
  end if;
  perform set_config('app.audit_reason', 'Role changed', true);
  update public.organisation_memberships set role_id = p_role where id = p_membership;
end $$;

-- Members and their roles (for the Users page and roster pickers).
drop function public.list_members(uuid);
create function public.list_members(p_org uuid)
returns table (membership_id uuid, user_id uuid, full_name text, email text, role public.org_role,
               status public.membership_status, joined_at timestamptz, role_id uuid, role_name text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.user_id, p.full_name, u.email::text, m.role, m.status, m.created_at, m.role_id, r.name
  from public.organisation_memberships m
  join auth.users u on u.id = m.user_id
  join public.roles r on r.id = m.role_id
  left join public.user_profiles p on p.id = m.user_id
  where m.organisation_id = p_org
    and private.has_any_permission(p_org, array['users.manage','shifts.view_all'])
  order by m.status, p.full_name;
$$;
revoke all on function public.list_members(uuid) from public, anon;
grant execute on function public.list_members(uuid) to authenticated;

-- The signed-in user's roles and permissions in each organisation (session).
create or replace function public.my_access()
returns table (organisation_id uuid, role_id uuid, role_name text, base_role public.org_role, system_key text, permissions text[])
language sql stable security definer set search_path = '' as $$
  select m.organisation_id, r.id, r.name, m.role, r.system_key,
         case when r.active then coalesce(
           (select array_agg(rp.permission_key order by rp.permission_key) from public.role_permissions rp where rp.role_id = r.id),
           '{}') else '{}' end
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id
  where m.user_id = (select auth.uid()) and m.status = 'active';
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- People assigned to a role (role detail page).
create or replace function public.role_members(p_role uuid)
returns table (membership_id uuid, full_name text, email text, status public.membership_status)
language sql stable security definer set search_path = '' as $$
  select m.id, p.full_name, u.email::text, m.status
  from public.roles r
  join public.organisation_memberships m on m.role_id = r.id
  join auth.users u on u.id = m.user_id
  left join public.user_profiles p on p.id = m.user_id
  where r.id = p_role
    and private.has_any_permission(r.organisation_id, array['roles.manage','users.manage'])
  order by p.full_name;
$$;

-- Role history with actor names (role detail page).
create or replace function public.role_history(p_role uuid)
returns table (id uuid, action text, added text[], removed text[], details jsonb, actor_name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, e.action, e.added, e.removed, e.details, coalesce(p.full_name, 'System'), e.created_at
  from public.role_change_events e
  join public.roles r on r.id = e.role_id
  left join public.user_profiles p on p.id = e.actor_id
  where e.role_id = p_role
    and private.has_permission(r.organisation_id, 'roles.manage')
  order by e.created_at desc
  limit 200;
$$;

-- ---------------------------------------------------------------------------
-- Invitations carry a role
-- ---------------------------------------------------------------------------
create or replace function public.create_role_invitation(p_org uuid, p_email text, p_role_id uuid, p_employee uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
  r public.roles;
begin
  if not private.has_permission(p_org, 'users.manage') then
    raise exception 'You do not have permission to invite users' using errcode = '42501';
  end if;
  select * into r from public.roles where id = p_role_id and organisation_id = p_org;
  if not found then raise exception 'Role not found' using errcode = 'P0002'; end if;
  if not r.active then raise exception 'That role is deactivated' using errcode = 'P0001'; end if;
  if not private.can_grant_role(p_org, p_role_id) then
    raise exception 'You can only invite people to a role whose permissions you hold yourself' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if exists (select 1 from public.organisation_memberships m join auth.users u on u.id = m.user_id
             where m.organisation_id = p_org and lower(u.email) = v_email and m.status = 'active') then
    raise exception 'That person is already a member of this organisation' using errcode = '23505';
  end if;
  if p_employee is not null and not exists (
    select 1 from public.employees where id = p_employee and organisation_id = p_org and user_id is null) then
    raise exception 'Employee not found or already linked to a login' using errcode = 'P0002';
  end if;

  update public.invitations set revoked_at = now()
   where organisation_id = p_org and email = v_email and accepted_at is null and revoked_at is null;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.invitations (organisation_id, email, role, role_id, employee_id, token_hash, invited_by)
  values (p_org, v_email, r.base_role, p_role_id, p_employee, private.hash_token(v_token), (select auth.uid()));
  return v_token;
end $$;
revoke all on function public.create_role_invitation(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.create_role_invitation(uuid, text, uuid, uuid) to authenticated;

-- The original enum version stays for compatibility and goes through the same checks.
create or replace function public.create_invitation(p_org uuid, p_email text, p_role public.org_role, p_employee uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_role uuid;
begin
  select id into v_role from public.roles where organisation_id = p_org and system_key = p_role::text;
  if v_role is null or not private.has_permission(p_org, 'users.manage') then
    raise exception 'You do not have permission to invite users' using errcode = '42501';
  end if;
  return public.create_role_invitation(p_org, p_email, v_role, p_employee);
end $$;

create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  i public.invitations;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(email) into v_email from auth.users where id = v_uid;

  select * into i from public.invitations where token_hash = private.hash_token(p_token) for update;
  if not found or i.revoked_at is not null then
    raise exception 'This invitation is not valid' using errcode = 'P0002';
  end if;
  if i.accepted_at is not null then
    raise exception 'This invitation has already been used' using errcode = 'P0001';
  end if;
  if i.expires_at < now() then
    raise exception 'This invitation has expired' using errcode = 'P0001';
  end if;
  if i.email <> v_email then
    raise exception 'This invitation was sent to a different email address' using errcode = '42501';
  end if;
  if not exists (select 1 from public.roles where id = i.role_id and active) then
    raise exception 'The role on this invitation is no longer available. Ask for a new invitation.' using errcode = 'P0001';
  end if;

  perform set_config('app.audit_reason', 'Invitation accepted', true);
  -- The role was checked against the inviter when the invitation was created.
  perform set_config('app.role_grant', 'invitation', true);
  insert into public.organisation_memberships (organisation_id, user_id, role, role_id, status, invited_by)
  values (i.organisation_id, v_uid, i.role, i.role_id, 'active', i.invited_by)
  on conflict (organisation_id, user_id) do update set role_id = excluded.role_id, status = 'active';
  perform set_config('app.role_grant', '', true);

  if i.employee_id is not null then
    update public.employees set user_id = v_uid
     where id = i.employee_id and organisation_id = i.organisation_id and user_id is null;
  end if;

  update public.invitations set accepted_at = now(), accepted_by = v_uid where id = i.id;
  update public.user_profiles set last_active_organisation_id = i.organisation_id where id = v_uid;
  return i.organisation_id;
end $$;

-- The invitation landing page shows the role's name.
create or replace function public.get_invitation(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'organisation_name', coalesce(o.trading_name, o.legal_name),
    'role', i.role,
    'role_name', r.name,
    'email', i.email,
    'status', case when i.accepted_at is not null then 'accepted'
                   when i.revoked_at is not null then 'revoked'
                   when i.expires_at < now() then 'expired'
                   else 'open' end)
  from public.invitations i
  join public.organisations o on o.id = i.organisation_id
  left join public.roles r on r.id = i.role_id
  where i.token_hash = private.hash_token(p_token);
$$;

revoke all on function public.create_role(uuid, text, text, public.org_role, uuid) from public, anon;
revoke all on function public.update_role(uuid, text, text) from public, anon;
revoke all on function public.set_role_active(uuid, boolean) from public, anon;
revoke all on function public.set_role_permissions(uuid, text[]) from public, anon;
revoke all on function public.assign_member_role(uuid, uuid) from public, anon;
revoke all on function public.role_members(uuid) from public, anon;
revoke all on function public.role_history(uuid) from public, anon;
grant execute on function public.create_role(uuid, text, text, public.org_role, uuid) to authenticated;
grant execute on function public.update_role(uuid, text, text) to authenticated;
grant execute on function public.set_role_active(uuid, boolean) to authenticated;
grant execute on function public.set_role_permissions(uuid, text[]) to authenticated;
grant execute on function public.assign_member_role(uuid, uuid) to authenticated;
grant execute on function public.role_members(uuid) to authenticated;
grant execute on function public.role_history(uuid) to authenticated;

-- Permission changes are recorded in role_change_events; the role row itself
-- also goes to the general audit log.
create trigger audit after insert or update on public.roles
  for each row execute function private.audit_row();

-- =============================================================================
-- Access rules and database functions: role checks → permissions
-- (generated from the 1.1.0 audit of every policy and function that used
--  is_admin / is_manager / can_manage / managed_org_ids)
-- =============================================================================
alter policy attc_select on public.attendance_corrections
  using (((organisation_id IN ( SELECT private.orgs_with_permission('attendance.view_all') AS orgs)) OR (attendance_id IN ( SELECT a.id
   FROM shift_attendance a
  WHERE (a.employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))))));

alter policy atte_select on public.attendance_exceptions
  using (((organisation_id IN ( SELECT private.orgs_with_permission('attendance.view_all') AS orgs)) OR (employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))));

alter policy audit_select on public.audit_logs
  using (private.has_permission(organisation_id, 'audit.view'));

alter policy cr_select on public.checklist_responses
  using (((organisation_id IN ( SELECT private.orgs_with_permission('checklists.view_results') AS orgs)) OR (item_id IN ( SELECT i.id
   FROM (shift_checklist_items i
     JOIN shift_checklists c ON ((c.id = i.shift_checklist_id)))
  WHERE (c.shift_id IN ( SELECT private.my_confirmed_shift_ids() AS my_confirmed_shift_ids))))));

alter policy cti_delete on public.checklist_template_items
  using (private.has_permission(organisation_id, 'checklists.manage'));

alter policy cti_insert on public.checklist_template_items
  with check (private.has_permission(organisation_id, 'checklists.manage'));

alter policy cti_select on public.checklist_template_items
  using (private.has_any_permission(organisation_id, array['checklists.view_results','checklists.manage']));

alter policy cti_update on public.checklist_template_items
  using (private.has_permission(organisation_id, 'checklists.manage'))
  with check (private.has_permission(organisation_id, 'checklists.manage'));

alter policy ct_insert on public.checklist_templates
  with check (private.has_permission(organisation_id, 'checklists.manage'));

alter policy ct_select on public.checklist_templates
  using (private.has_any_permission(organisation_id, array['checklists.view_results','checklists.manage']));

alter policy ct_update on public.checklist_templates
  using (private.has_permission(organisation_id, 'checklists.manage'))
  with check (private.has_permission(organisation_id, 'checklists.manage'));

alter policy ea_delete on public.employee_availability
  using ((private.has_permission(organisation_id, 'employees.manage') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy ea_insert on public.employee_availability
  with check ((private.has_permission(organisation_id, 'employees.manage') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy ea_select on public.employee_availability
  using ((private.has_permission(organisation_id, 'availability.view_all') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy ea_update on public.employee_availability
  using ((private.has_permission(organisation_id, 'employees.manage') OR (employee_id = private.current_employee_id(organisation_id))))
  with check ((private.has_permission(organisation_id, 'employees.manage') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy ec_delete on public.employee_certifications
  using (private.has_permission(organisation_id, 'employees.manage'));

alter policy ec_insert on public.employee_certifications
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy ec_select on public.employee_certifications
  using ((private.has_permission(organisation_id, 'employees.view') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy ec_update on public.employee_certifications
  using (private.has_permission(organisation_id, 'employees.manage'))
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy el_delete on public.employee_locations
  using (private.has_permission(organisation_id, 'employees.manage'));

alter policy el_insert on public.employee_locations
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy el_select on public.employee_locations
  using ((private.has_permission(organisation_id, 'employees.view') OR (employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))));

alter policy eq_delete on public.employee_qualifications
  using (private.has_permission(organisation_id, 'employees.manage'));

alter policy eq_insert on public.employee_qualifications
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy eq_select on public.employee_qualifications
  using ((private.has_permission(organisation_id, 'employees.view') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy eq_update on public.employee_qualifications
  using (private.has_permission(organisation_id, 'employees.manage'))
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy eu_delete on public.employee_unavailability
  using ((private.has_permission(organisation_id, 'leave.approve') OR ((employee_id = private.current_employee_id(organisation_id)) AND ((status = 'pending'::approval_status) OR (kind = 'unavailable'::unavailability_kind)))));

alter policy eu_insert on public.employee_unavailability
  with check ((private.has_permission(organisation_id, 'leave.approve') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy eu_select on public.employee_unavailability
  using ((private.has_permission(organisation_id, 'availability.view_all') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy eu_update on public.employee_unavailability
  using ((private.has_permission(organisation_id, 'leave.approve') OR (employee_id = private.current_employee_id(organisation_id))))
  with check ((private.has_permission(organisation_id, 'leave.approve') OR (employee_id = private.current_employee_id(organisation_id))));

alter policy employee_insert on public.employees
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy employee_select on public.employees
  using ((private.has_permission(organisation_id, 'employees.view') OR ((user_id = ( SELECT auth.uid() AS uid)) AND private.is_member(organisation_id))));

alter policy employee_update on public.employees
  using (private.has_permission(organisation_id, 'employees.manage'))
  with check (private.has_permission(organisation_id, 'employees.manage'));

alter policy invitation_select on public.invitations
  using (private.has_permission(organisation_id, 'users.manage'));

alter policy membership_delete on public.organisation_memberships
  using (private.has_permission(organisation_id, 'users.manage'));

alter policy membership_insert on public.organisation_memberships
  with check (private.has_permission(organisation_id, 'users.manage'));

alter policy membership_update on public.organisation_memberships
  using (private.has_permission(organisation_id, 'users.manage'))
  with check (private.has_permission(organisation_id, 'users.manage'));

alter policy org_update on public.organisations
  using (private.has_permission(id, 'organisation.update'))
  with check (private.has_permission(id, 'organisation.update'));

alter policy pa_insert on public.participant_alerts
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pa_select on public.participant_alerts
  using ((private.has_permission(organisation_id, 'participants.view_sensitive') OR private.worker_can_view_participant_sensitive(participant_id)));

alter policy pa_update on public.participant_alerts
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pc_delete on public.participant_contacts
  using (private.has_permission(organisation_id, 'participants.manage'));

alter policy pc_insert on public.participant_contacts
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pc_select on public.participant_contacts
  using ((private.has_permission(organisation_id, 'participants.view') OR private.worker_can_view_participant(participant_id)));

alter policy pc_update on public.participant_contacts
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pg_insert on public.participant_goals
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pg_select on public.participant_goals
  using ((private.has_permission(organisation_id, 'participants.view_sensitive') OR private.worker_can_view_participant_sensitive(participant_id)));

alter policy pg_update on public.participant_goals
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pl_delete on public.participant_locations
  using (private.has_permission(organisation_id, 'participants.manage'));

alter policy pl_insert on public.participant_locations
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pl_select on public.participant_locations
  using (private.has_permission(organisation_id, 'participants.view'));

alter policy ppw_delete on public.participant_preferred_workers
  using (private.has_permission(organisation_id, 'participants.manage'));

alter policy ppw_insert on public.participant_preferred_workers
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy ppw_select on public.participant_preferred_workers
  using (private.has_permission(organisation_id, 'participants.view'));

alter policy ppw_update on public.participant_preferred_workers
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy psi_delete on public.participant_sensitive_info
  using (private.has_permission(organisation_id, 'participants.manage'));

alter policy psi_insert on public.participant_sensitive_info
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy psi_select on public.participant_sensitive_info
  using ((private.has_permission(organisation_id, 'participants.view_sensitive') OR private.worker_can_view_participant_sensitive(participant_id)));

alter policy psi_update on public.participant_sensitive_info
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy participant_insert on public.participants
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy participant_select on public.participants
  using (((organisation_id IN ( SELECT private.orgs_with_permission('participants.view') AS orgs)) OR (id IN ( SELECT private.worker_visible_participant_ids() AS worker_visible_participant_ids))));

alter policy participant_update on public.participants
  using (private.has_permission(organisation_id, 'participants.manage'))
  with check (private.has_permission(organisation_id, 'participants.manage'));

alter policy pnact_select on public.progress_note_activity
  using (((organisation_id IN ( SELECT private.orgs_with_permission('notes.view_all') AS orgs)) OR (note_id IN ( SELECT n.id
   FROM progress_notes n
  WHERE (n.employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))))));

alter policy pna_select on public.progress_note_amendments
  using (((organisation_id IN ( SELECT private.orgs_with_permission('notes.view_all') AS orgs)) OR (note_id IN ( SELECT n.id
   FROM progress_notes n
  WHERE (n.employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))))));

alter policy pns_insert on public.progress_note_sections
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy pns_update on public.progress_note_sections
  using (private.has_permission(organisation_id, 'settings.manage'))
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy pn_select on public.progress_notes
  using (((organisation_id IN ( SELECT private.orgs_with_permission('notes.view_all') AS orgs)) OR (employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))));

alter policy sl_insert on public.service_locations
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy sl_update on public.service_locations
  using (private.has_permission(organisation_id, 'settings.manage'))
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy sa_delete on public.shift_assignments
  using (private.has_permission(organisation_id, 'shifts.allocate'));

alter policy sa_select on public.shift_assignments
  using (((organisation_id IN ( SELECT private.orgs_with_permission('shifts.view_all') AS orgs)) OR (employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))));

alter policy att_select on public.shift_attendance
  using (((organisation_id IN ( SELECT private.orgs_with_permission('attendance.view_all') AS orgs)) OR (employee_id IN ( SELECT private.my_employee_ids() AS my_employee_ids))));

alter policy sci_select on public.shift_checklist_items
  using (((organisation_id IN ( SELECT private.orgs_with_permission('checklists.view_results') AS orgs)) OR (shift_checklist_id IN ( SELECT c.id
   FROM shift_checklists c
  WHERE (c.shift_id IN ( SELECT private.my_confirmed_shift_ids() AS my_confirmed_shift_ids))))));

alter policy sc_select on public.shift_checklists
  using (((organisation_id IN ( SELECT private.orgs_with_permission('checklists.view_results') AS orgs)) OR (shift_id IN ( SELECT private.my_confirmed_shift_ids() AS my_confirmed_shift_ids))));

alter policy se_select on public.shift_events
  using (((organisation_id IN ( SELECT private.orgs_with_permission('shifts.view_all') AS orgs)) OR (shift_id IN ( SELECT private.my_assigned_shift_ids() AS my_assigned_shift_ids))));

alter policy sin_all on public.shift_internal_notes
  using (private.has_permission(organisation_id, 'shifts.manage'))
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy sp_delete on public.shift_participants
  using (private.has_permission(organisation_id, 'shifts.manage'));

alter policy sp_insert on public.shift_participants
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy sp_select on public.shift_participants
  using (((organisation_id IN ( SELECT private.orgs_with_permission('shifts.view_all') AS orgs)) OR (shift_id IN ( SELECT private.my_assigned_shift_ids() AS my_assigned_shift_ids))));

alter policy sp_update on public.shift_participants
  using (private.has_permission(organisation_id, 'shifts.manage'))
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy sr_all on public.shift_recurrences
  using (private.has_permission(organisation_id, 'shifts.manage'))
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy shift_delete on public.shifts
  using ((private.has_permission(organisation_id, 'shifts.manage') AND (status = 'draft'::shift_status)));

alter policy shift_insert on public.shifts
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy shift_select on public.shifts
  using (((organisation_id IN ( SELECT private.orgs_with_permission('shifts.view_all') AS orgs)) OR (id IN ( SELECT private.my_assigned_shift_ids() AS my_assigned_shift_ids))));

alter policy shift_update on public.shifts
  using (private.has_permission(organisation_id, 'shifts.manage'))
  with check (private.has_permission(organisation_id, 'shifts.manage'));

alter policy str_delete on public.support_type_requirements
  using (private.has_permission(organisation_id, 'settings.manage'));

alter policy str_insert on public.support_type_requirements
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy str_update on public.support_type_requirements
  using (private.has_permission(organisation_id, 'settings.manage'))
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy st_insert on public.support_types
  with check (private.has_permission(organisation_id, 'settings.manage'));

alter policy st_update on public.support_types
  using (private.has_permission(organisation_id, 'settings.manage'))
  with check (private.has_permission(organisation_id, 'settings.manage'));

create policy sin_select on public.shift_internal_notes for select to authenticated
  using (private.has_permission(organisation_id, 'shifts.view_all'));
create policy sr_select on public.shift_recurrences for select to authenticated
  using (private.has_permission(organisation_id, 'shifts.view_all'));

do $outer$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'org logos: admins insert') then
    execute $p$alter policy "org logos: admins insert" on storage.objects
      with check (bucket_id = 'organisation-logos'
        and private.has_permission(private.try_uuid((storage.foldername(name))[1]), 'organisation.update'))$p$;
    execute $p$alter policy "org logos: admins update" on storage.objects
      using (bucket_id = 'organisation-logos'
        and private.has_permission(private.try_uuid((storage.foldername(name))[1]), 'organisation.update'))$p$;
    execute $p$alter policy "org logos: admins delete" on storage.objects
      using (bucket_id = 'organisation-logos'
        and private.has_permission(private.try_uuid((storage.foldername(name))[1]), 'organisation.update'))$p$;
  end if;
end $outer$;

CREATE OR REPLACE FUNCTION private.guard_shift_reschedule()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      elsif not private.has_permission(new.organisation_id, 'shifts.override_conflicts') then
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
end $function$;

CREATE OR REPLACE FUNCTION private.guard_unavailability()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.has_permission(new.organisation_id, 'leave.approve') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.amend_progress_note(p_note uuid, p_content jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.progress_notes; v_content jsonb; v_author boolean;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found then raise exception 'Note not found' using errcode = 'P0002'; end if;
  v_author := n.employee_id in (select private.my_employee_ids());
  if not (v_author or private.has_permission(n.organisation_id, 'notes.review')) then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status not in ('submitted', 'approved') then
    raise exception 'Edit the draft directly; amendments are for submitted notes' using errcode = 'P0001';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason for the amendment (at least 5 characters)' using errcode = '22023';
  end if;
  v_content := private.clean_note_content(n.organisation_id, coalesce(p_content, '{}'::jsonb));
  if v_content = n.content then raise exception 'Nothing has changed' using errcode = '22023'; end if;

  insert into public.progress_note_amendments (organisation_id, note_id, from_version, previous_content, new_content, reason, amended_by)
  values (n.organisation_id, n.id, n.version, n.content, v_content, btrim(p_reason), (select auth.uid()));
  perform set_config('app.note_amendment', 'on', true);
  update public.progress_notes set content = v_content, version = version + 1 where id = n.id returning * into n;
  perform set_config('app.note_amendment', '', true);
  if array_length(private.missing_note_sections(n), 1) > 0 then
    raise exception 'An amendment can''t remove a required section' using errcode = '22023';
  end if;
  perform private.note_activity(n, 'amended', p_reason);
  if v_author then
    perform private.notify_shift_managers(n.shift_id, 'note_amended', 'Progress note amended', private.shift_label(n.shift_id));
  else
    perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_amended',
      'Your progress note was amended', private.shift_label(n.shift_id) || ' · ' || btrim(p_reason), 'progress_note', n.id);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.approve_progress_note(p_note uuid, p_comment text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.progress_notes;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found or not private.has_permission(n.organisation_id, 'notes.review') then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status <> 'submitted' then raise exception 'Only submitted notes can be approved' using errcode = 'P0001'; end if;
  update public.progress_notes
     set status = 'approved', approved_at = now(), reviewed_by = (select auth.uid()), reviewed_at = now(),
         review_comment = coalesce(nullif(btrim(p_comment), ''), review_comment)
   where id = n.id returning * into n;
  perform private.note_activity(n, 'approved', p_comment);
  perform private.log_shift_event(n.organisation_id, n.shift_id, 'note_approved', n.employee_id);
  perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_approved',
    'Progress note approved', private.shift_label(n.shift_id), 'progress_note', n.id);
end $function$;

CREATE OR REPLACE FUNCTION public.assign_worker(p_shift uuid, p_employee uuid, p_mode text DEFAULT 'offer'::text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  v_conflicts jsonb;
  v_status public.assignment_status;
  v_id uuid;
  v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.has_permission(s.organisation_id, 'shifts.allocate') then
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
    if not private.has_permission(s.organisation_id, 'shifts.override_conflicts') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.cancel_shift(p_shift uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.has_permission(s.organisation_id, 'shifts.manage') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.correct_attendance(p_assignment uuid, p_clock_in timestamp with time zone, p_clock_out timestamp with time zone, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.shift_assignments;
  s public.shifts;
  t public.shift_attendance;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_changed boolean := false;
begin
  select * into a from public.shift_assignments where id = p_assignment for update;
  if not found or not private.has_permission(a.organisation_id, 'attendance.manage') then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Give a reason for the correction (at least 5 characters)' using errcode = '22023';
  end if;
  if p_clock_in is null then
    raise exception 'Enter the start time' using errcode = '22023';
  end if;
  if p_clock_out is not null and p_clock_out <= p_clock_in then
    raise exception 'The finish must be after the start' using errcode = '22023';
  end if;
  if p_clock_in > now() + interval '5 minutes' or p_clock_out > now() + interval '5 minutes' then
    raise exception 'Attendance cannot be recorded in the future' using errcode = '22023';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled', 'draft') then
    raise exception 'This shift is %', s.status using errcode = 'P0001';
  end if;

  select * into t from public.shift_attendance where assignment_id = a.id for update;
  if not found then
    insert into public.shift_attendance (organisation_id, shift_id, assignment_id, employee_id)
    values (a.organisation_id, a.shift_id, a.id, a.employee_id) returning * into t;
  end if;

  if t.clock_in_at is distinct from p_clock_in then
    insert into public.attendance_corrections (organisation_id, attendance_id, field, old_value, new_value, reason, corrected_by)
    values (t.organisation_id, t.id, 'clock_in_at', t.clock_in_at, p_clock_in, v_reason, (select auth.uid()));
    v_changed := true;
  end if;
  if t.clock_out_at is distinct from p_clock_out then
    insert into public.attendance_corrections (organisation_id, attendance_id, field, old_value, new_value, reason, corrected_by)
    values (t.organisation_id, t.id, 'clock_out_at', t.clock_out_at, p_clock_out, v_reason, (select auth.uid()));
    v_changed := true;
  end if;
  if not v_changed then return to_jsonb(t); end if;

  update public.shift_attendance
     set clock_in_at = p_clock_in,
         clock_in_method = case when clock_in_at is distinct from p_clock_in then 'manager_entry'::public.attendance_method else clock_in_method end,
         clock_out_at = p_clock_out,
         clock_out_method = case when p_clock_out is null then null
                                 when clock_out_at is distinct from p_clock_out then 'manager_entry'::public.attendance_method
                                 else clock_out_method end
   where id = t.id
   returning * into t;

  perform private.log_shift_event(s.organisation_id, s.id, 'attendance_corrected', a.employee_id, jsonb_build_object('reason', v_reason));
  perform private.notify(s.organisation_id, (select user_id from public.employees where id = a.employee_id),
    'attendance_corrected', 'Your attendance was corrected', private.shift_label(s.id) || ' · ' || v_reason, 'shift', s.id);
  -- A recorded time resolves any open missed-clock exception for this allocation.
  update public.attendance_exceptions
     set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid()), resolution = 'Attendance recorded: ' || v_reason
   where assignment_id = a.id and status = 'open'
     and ((kind = 'missed_clock_in') or (kind = 'missed_clock_out' and t.clock_out_at is not null));
  perform private.update_shift_progress(s.id);
  return to_jsonb(t);
end $function$;

CREATE OR REPLACE FUNCTION public.get_shift_conflicts(p_shift uuid, p_employee uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not found or not private.has_permission(s.organisation_id, 'shifts.view_all') then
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

  -- Credentials required by the shift's support type: held, and not expiring before the shift.
  for r in
    select req.kind from public.support_type_requirements req
    where req.support_type_id = s.support_type_id and req.mandatory
      and not exists (
        select 1 from public.employee_certifications c
        where c.employee_id = p_employee and c.kind = req.kind
          and (c.expires_on is null or c.expires_on >= (s.starts_at at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','missing_credential','kind', r.kind,
      'message','Missing or expired credential required for this support type: ' || replace(r.kind::text, '_', ' ')));
  end loop;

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
end $function$;

CREATE OR REPLACE FUNCTION public.record_attendance_exception(p_shift uuid, p_assignment uuid, p_kind attendance_exception_kind, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  a public.shift_assignments;
  v_manager boolean;
  v_id uuid;
begin
  select * into s from public.shifts where id = p_shift;
  if not found then raise exception 'Shift not found' using errcode = 'P0002'; end if;
  v_manager := private.has_permission(s.organisation_id, 'attendance.manage');
  if p_assignment is not null then
    select * into a from public.shift_assignments where id = p_assignment and shift_id = p_shift;
    if not found then raise exception 'Allocation not found' using errcode = 'P0002'; end if;
  end if;
  if not v_manager then
    if a.id is null or a.employee_id not in (select private.my_employee_ids()) or a.status not in ('assigned', 'accepted') then
      raise exception 'Shift not found' using errcode = 'P0002';
    end if;
    if p_kind not in ('participant_cancellation', 'interrupted_shift', 'emergency_termination', 'worker_cancellation') then
      raise exception 'Only a coordinator can record this kind of exception' using errcode = '42501';
    end if;
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then
    raise exception 'Describe what happened' using errcode = '22023';
  end if;
  if p_kind in ('worker_no_show', 'worker_cancellation', 'late_arrival', 'early_departure', 'missed_clock_in', 'missed_clock_out')
     and a.id is null then
    raise exception 'Choose the worker this applies to' using errcode = '22023';
  end if;

  v_id := private.add_exception(s, a.id, a.employee_id, p_kind, p_reason);
  if not v_manager then
    perform private.notify_shift_managers(s.id, 'attendance_exception',
      initcap(replace(p_kind::text, '_', ' ')) || ' reported', private.shift_label(s.id));
  end if;
  perform private.update_shift_progress(s.id);
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.refresh_attendance_exceptions(p_org uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.has_permission(p_org, 'attendance.manage') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return private.detect_missed_attendance(p_org);
end $function$;

CREATE OR REPLACE FUNCTION public.remove_assignment(p_assignment uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.shift_assignments;
begin
  select * into a from public.shift_assignments where id = p_assignment for update;
  if not found or not private.has_permission(a.organisation_id, 'shifts.allocate') then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if a.status not in ('offered','assigned','accepted') then
    raise exception 'This worker is no longer allocated' using errcode = 'P0001';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Removed from shift'), true);
  update public.shift_assignments set status = 'cancelled' where id = p_assignment;
end $function$;

CREATE OR REPLACE FUNCTION public.reschedule_shift(p_shift uuid, p_local_start timestamp without time zone, p_local_end timestamp without time zone, p_override_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.shifts; v_tz text;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.has_permission(s.organisation_id, 'shifts.manage') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.resolve_attendance_exception(p_exception uuid, p_resolution text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x public.attendance_exceptions;
begin
  select * into x from public.attendance_exceptions where id = p_exception for update;
  if not found or not private.has_permission(x.organisation_id, 'attendance.manage') then
    raise exception 'Exception not found' using errcode = 'P0002';
  end if;
  if x.status = 'resolved' then return; end if;
  if coalesce(char_length(btrim(p_resolution)), 0) < 3 then
    raise exception 'Describe how it was resolved' using errcode = '22023';
  end if;
  update public.attendance_exceptions
     set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid()), resolution = btrim(p_resolution)
   where id = x.id;
end $function$;

CREATE OR REPLACE FUNCTION public.return_progress_note(p_note uuid, p_comment text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.progress_notes;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found or not private.has_permission(n.organisation_id, 'notes.review') then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status <> 'submitted' then raise exception 'Only submitted notes can be returned' using errcode = 'P0001'; end if;
  if coalesce(char_length(btrim(p_comment)), 0) < 5 then
    raise exception 'Say what needs clarifying (at least 5 characters)' using errcode = '22023';
  end if;
  update public.progress_notes
     set status = 'returned', reviewed_by = (select auth.uid()), reviewed_at = now(), review_comment = btrim(p_comment)
   where id = n.id returning * into n;
  perform private.note_activity(n, 'returned', p_comment);
  perform private.log_shift_event(n.organisation_id, n.shift_id, 'note_returned', n.employee_id);
  perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_returned',
    'Progress note returned for clarification', private.shift_label(n.shift_id), 'progress_note', n.id);
end $function$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_invitation uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org uuid;
begin
  select organisation_id into v_org from public.invitations where id = p_invitation;
  if v_org is null or not private.has_permission(v_org, 'users.manage') then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  update public.invitations set revoked_at = now()
   where id = p_invitation and accepted_at is null and revoked_at is null;
end $function$;

CREATE OR REPLACE FUNCTION public.save_checklist_response(p_item uuid, p_status checklist_status, p_explanation text DEFAULT NULL::text, p_observation text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  i public.shift_checklist_items;
  c public.shift_checklists;
  s public.shifts;
  v_manager boolean;
  v_emp uuid;
  t public.shift_attendance;
begin
  select * into i from public.shift_checklist_items where id = p_item;
  if not found then raise exception 'Checklist item not found' using errcode = 'P0002'; end if;
  select * into c from public.shift_checklists where id = i.shift_checklist_id;
  select * into s from public.shifts where id = c.shift_id;
  v_manager := private.has_permission(s.organisation_id, 'attendance.manage');

  if not v_manager then
    select a.employee_id into v_emp from public.shift_assignments a
    where a.shift_id = s.id and a.status in ('assigned', 'accepted') and a.employee_id in (select private.my_employee_ids());
    if v_emp is null then raise exception 'Checklist item not found' using errcode = 'P0002'; end if;
    select * into t from public.shift_attendance where shift_id = s.id and employee_id = v_emp;
    if t.clock_in_at is null then
      raise exception 'Clock in before completing the checklist' using errcode = 'P0001';
    end if;
    if t.clock_out_at is not null and now() > t.clock_out_at + interval '12 hours' then
      raise exception 'The checklist closed 12 hours after you clocked out. Ask your coordinator to update it' using errcode = 'P0001';
    end if;
    if p_status = 'completed' and i.required_credential is not null and not exists (
         select 1 from public.employee_certifications ec
         where ec.employee_id = v_emp and ec.kind = i.required_credential
           and (ec.expires_on is null or ec.expires_on >= (now() at time zone 'utc')::date)) then
      raise exception 'This task needs a current % credential. Choose "Unable to complete" and explain', replace(i.required_credential::text, '_', ' ')
        using errcode = '42501';
    end if;
  end if;

  if i.requires_explanation and p_status in ('not_completed', 'participant_declined', 'unable_to_complete')
     and coalesce(char_length(btrim(p_explanation)), 0) < 3 then
    raise exception 'Explain why this wasn''t completed' using errcode = '22023';
  end if;

  insert into public.checklist_responses (organisation_id, item_id, status, explanation, observation, responded_by, employee_id, responded_at)
  values (s.organisation_id, i.id, p_status, nullif(btrim(p_explanation), ''), nullif(btrim(p_observation), ''), (select auth.uid()), v_emp, now())
  on conflict (item_id) do update
    set status = excluded.status, explanation = excluded.explanation, observation = excluded.observation,
        responded_by = excluded.responded_by, employee_id = coalesce(excluded.employee_id, public.checklist_responses.employee_id),
        responded_at = excluded.responded_at;
end $function$;

CREATE OR REPLACE FUNCTION public.save_shift(p_org uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_support uuid := nullif(p ->> 'support_type_id', '')::uuid;
  v_location uuid := nullif(p ->> 'service_location_id', '')::uuid;
  v_contact uuid := nullif(p ->> 'contact_user_id', '')::uuid;
  v_category public.shift_category;
begin
  if not private.has_permission(p_org, 'shifts.manage') then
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

  -- Support type decides the category (kept for compatibility); a bare category is still accepted.
  if v_support is not null then
    select category into v_category from public.support_types where id = v_support and organisation_id = p_org;
    if not found then raise exception 'Choose a support type' using errcode = 'P0002'; end if;
  else
    v_category := nullif(p ->> 'category', '')::public.shift_category;
    if v_category is null then raise exception 'Choose a support type' using errcode = '22023'; end if;
    select id into v_support from public.support_types
      where organisation_id = p_org and category = v_category and active order by sort_order limit 1;
  end if;
  if v_location is not null and not exists (select 1 from public.service_locations where id = v_location and organisation_id = p_org) then
    raise exception 'Service location not found' using errcode = 'P0002';
  end if;
  if v_contact is not null and not exists (
       select 1 from public.organisation_memberships
       where organisation_id = p_org and user_id = v_contact and status = 'active' and role in ('administrator', 'coordinator')) then
    raise exception 'The contact person must be an active administrator or coordinator' using errcode = '22023';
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
      category = v_category,
      support_type_id = v_support,
      service_location_id = v_location,
      contact_user_id = coalesce(v_contact, v_existing.contact_user_id),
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
                               created_by, updated_by, support_type_id, service_location_id, contact_user_id)
    values (p_org, p ->> 'title', v_category, v_status,
            (d + v_start) at time zone v_tz,
            (d + v_end + case when v_end <= v_start then interval '1 day' else interval '0' end) at time zone v_tz,
            nullif(p ->> 'description', ''), nullif(p ->> 'location_name', ''), nullif(p ->> 'address_line1', ''),
            nullif(p ->> 'suburb', ''), nullif(p ->> 'state', ''), nullif(p ->> 'postcode', ''),
            coalesce((p ->> 'required_workers')::smallint, 1), v_rec_id, nullif(p ->> 'duplicated_from', '')::uuid,
            (select auth.uid()), (select auth.uid()), v_support, v_location, coalesce(v_contact, (select auth.uid())))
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
end $function$;

CREATE OR REPLACE FUNCTION public.set_attendance_location(p_org uuid, p_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.has_permission(p_org, 'settings.manage') then raise exception 'You do not have permission to change this' using errcode = '42501'; end if;
  update public.organisations set attendance_location_enabled = coalesce(p_enabled, false) where id = p_org;
end $function$;

CREATE OR REPLACE FUNCTION public.set_note_settings(p_org uuid, p_require_approval boolean, p_ai_assistant boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.has_permission(p_org, 'settings.manage') then raise exception 'You do not have permission to change this' using errcode = '42501'; end if;
  update public.organisations
     set notes_require_approval = coalesce(p_require_approval, notes_require_approval),
         ai_note_assistant_enabled = coalesce(p_ai_assistant, ai_note_assistant_enabled)
   where id = p_org;
end $function$;

CREATE OR REPLACE FUNCTION public.start_shift_checklists(p_shift uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  t record;
  v_list uuid;
  n int := 0;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not (private.has_any_permission(s.organisation_id, array['shifts.manage','attendance.manage']) or p_shift in (select private.my_confirmed_shift_ids())) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled', 'draft') then
    raise exception 'This shift is %', s.status using errcode = 'P0001';
  end if;
  for t in
    select ct.* from public.checklist_templates ct
    where ct.organisation_id = s.organisation_id and ct.active
      and (ct.support_type_id is not null or ct.participant_id is not null)
      and (ct.support_type_id is null or ct.support_type_id = s.support_type_id)
      and (ct.participant_id is null or ct.participant_id in (select participant_id from public.shift_participants where shift_id = s.id))
      and not exists (select 1 from public.shift_checklists sc where sc.shift_id = s.id and sc.template_id = ct.id)
    order by ct.participant_id nulls first, ct.name
  loop
    insert into public.shift_checklists (organisation_id, shift_id, template_id, name, started_by)
    values (s.organisation_id, s.id, t.id, t.name, (select auth.uid()))
    returning id into v_list;
    insert into public.shift_checklist_items (organisation_id, shift_checklist_id, position, label, guidance, requires_explanation, required_credential)
    select s.organisation_id, v_list, i.position, i.label, i.guidance, i.requires_explanation, i.required_credential
    from public.checklist_template_items i where i.template_id = t.id order by i.position, i.created_at;
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.suggest_workers(p_shift uuid)
 RETURNS TABLE(employee_id uuid, full_name text, job_position text, preferred boolean, has_login boolean, allocation_status assignment_status, conflicts jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or not private.has_permission(s.organisation_id, 'shifts.allocate') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.upcoming_conflicts(p_org uuid, p_days integer DEFAULT 14)
 RETURNS TABLE(shift_id uuid, title text, starts_at timestamp with time zone, employee_id uuid, employee_name text, conflicts jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare r record; v jsonb;
begin
  if not private.has_permission(p_org, 'shifts.view_all') then
    raise exception 'You do not have permission to view this' using errcode = '42501';
  end if;
  for r in
    select s.id as sid, s.title as stitle, s.starts_at as sstart, e.id as eid,
           e.first_name || ' ' || e.last_name as ename, coalesce(a.conflicts, '[]'::jsonb) as overridden
    from public.shift_assignments a
    join public.shifts s on s.id = a.shift_id
    join public.employees e on e.id = a.employee_id
    where s.organisation_id = p_org
      and s.status not in ('cancelled', 'completed', 'draft')
      and a.status in ('offered', 'assigned', 'accepted')
      and s.starts_at >= now() and s.starts_at < now() + make_interval(days => least(greatest(p_days, 1), 60))
    order by s.starts_at
  loop
    select coalesce(jsonb_agg(c), '[]'::jsonb) into v
    from jsonb_array_elements(public.get_shift_conflicts(r.sid, r.eid)) c
    where not exists (select 1 from jsonb_array_elements(r.overridden) o where o ->> 'code' = c ->> 'code');
    if jsonb_array_length(v) > 0 then
      shift_id := r.sid; title := r.stitle; starts_at := r.sstart; employee_id := r.eid; employee_name := r.ename; conflicts := v;
      return next;
    end if;
  end loop;
end $function$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
