-- CareRoster Phase 1 Stage 2 — 0007: staff invitations, logo storage
--
-- Invitations: an administrator creates an invitation for an email address
-- and role. The app shows a one-time link containing a random token; only a
-- SHA-256 hash of the token is stored. The link works only for a signed-in
-- user whose verified email matches the invitation, and only once.
-- No Supabase secret/service key is needed anywhere.

create table public.invitations (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  email            text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role             public.org_role not null,
  employee_id      uuid,
  token_hash       text not null unique,
  invited_by       uuid references auth.users(id) on delete set null,
  expires_at       timestamptz not null default now() + interval '7 days',
  accepted_at      timestamptz,
  accepted_by      uuid references auth.users(id) on delete set null,
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete set null (employee_id)
);
-- One open invitation per email per organisation.
create unique index invitations_open_email_key on public.invitations (organisation_id, email)
  where accepted_at is null and revoked_at is null;
create index invitations_org_idx on public.invitations (organisation_id, created_at desc);
create index invitations_org_employee_idx on public.invitations (organisation_id, employee_id) where employee_id is not null;

alter table public.invitations enable row level security;
revoke all on public.invitations from anon;
grant select on public.invitations to authenticated;   -- writes only via the functions below
create policy invitation_select on public.invitations for select to authenticated
  using (private.is_admin(organisation_id));

-- Audit: never copy the token hash into the audit log.
create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'token_hash' end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'token_hash' end;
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

create trigger audit after insert or update or delete on public.invitations
  for each row execute function private.audit_row();

create or replace function private.hash_token(p_token text)
returns text language sql immutable set search_path = '' as $$
  select encode(pg_catalog.sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

-- ---------------------------------------------------------------------------
-- create_invitation: administrators only. Returns the plain token ONCE.
-- Re-inviting the same email replaces the previous open invitation.
-- ---------------------------------------------------------------------------
create or replace function public.create_invitation(
  p_org uuid, p_email text, p_role public.org_role, p_employee uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
begin
  if not private.is_admin(p_org) then
    raise exception 'Only administrators can invite users' using errcode = '42501';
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
  insert into public.invitations (organisation_id, email, role, employee_id, token_hash, invited_by)
  values (p_org, v_email, p_role, p_employee, private.hash_token(v_token), (select auth.uid()));
  return v_token;
end $$;

create or replace function public.revoke_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select organisation_id into v_org from public.invitations where id = p_invitation;
  if v_org is null or not private.is_admin(v_org) then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  update public.invitations set revoked_at = now()
   where id = p_invitation and accepted_at is null and revoked_at is null;
end $$;

-- What the invite page shows before acceptance. Holding the token is the
-- authorisation (it is a 244-bit random secret), so this is callable signed out.
create or replace function public.get_invitation(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'organisation_name', coalesce(o.trading_name, o.legal_name),
    'role', i.role,
    'email', i.email,
    'status', case when i.accepted_at is not null then 'accepted'
                   when i.revoked_at is not null then 'revoked'
                   when i.expires_at < now() then 'expired'
                   else 'open' end)
  from public.invitations i join public.organisations o on o.id = i.organisation_id
  where i.token_hash = private.hash_token(p_token);
$$;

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

  perform set_config('app.audit_reason', 'Invitation accepted', true);
  insert into public.organisation_memberships (organisation_id, user_id, role, status, invited_by)
  values (i.organisation_id, v_uid, i.role, 'active', i.invited_by)
  on conflict (organisation_id, user_id) do update set role = excluded.role, status = 'active';

  if i.employee_id is not null then
    update public.employees set user_id = v_uid
     where id = i.employee_id and organisation_id = i.organisation_id and user_id is null;
  end if;

  update public.invitations set accepted_at = now(), accepted_by = v_uid where id = i.id;
  update public.user_profiles set last_active_organisation_id = i.organisation_id where id = v_uid;
  return i.organisation_id;
end $$;

revoke all on function public.create_invitation(uuid, text, public.org_role, uuid) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.get_invitation(text) from public;
grant execute on function public.create_invitation(uuid, text, public.org_role, uuid) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.get_invitation(text) to anon, authenticated;
revoke all on function private.hash_token(text) from public;

-- Member directory for administrators/coordinators: names and emails of
-- people in the organisation (emails live in auth.users, which the API
-- cannot read directly).
create or replace function public.list_members(p_org uuid)
returns table (membership_id uuid, user_id uuid, full_name text, email text, role public.org_role,
               status public.membership_status, joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.user_id, p.full_name, u.email::text, m.role, m.status, m.created_at
  from public.organisation_memberships m
  join auth.users u on u.id = m.user_id
  left join public.user_profiles p on p.id = m.user_id
  where m.organisation_id = p_org and private.is_manager(p_org)
  order by m.status, p.full_name;
$$;
revoke all on function public.list_members(uuid) from public, anon;
grant execute on function public.list_members(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Organisation logos (Supabase Storage). Path: <organisation_id>/<file>.
-- Public read (logos are not sensitive); only that organisation's
-- administrators can upload, replace or delete. Skipped when the storage
-- schema is absent (local test database).
-- ---------------------------------------------------------------------------
create or replace function private.try_uuid(p text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

do $outer$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('organisation-logos', 'organisation-logos', true, 1048576, array['image/png','image/jpeg','image/webp'])
    on conflict (id) do nothing;

    execute $p$create policy "org logos: admins insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'organisation-logos'
        and private.is_admin(private.try_uuid((storage.foldername(name))[1])))$p$;
    execute $p$create policy "org logos: admins update" on storage.objects for update to authenticated
      using (bucket_id = 'organisation-logos'
        and private.is_admin(private.try_uuid((storage.foldername(name))[1])))$p$;
    execute $p$create policy "org logos: admins delete" on storage.objects for delete to authenticated
      using (bucket_id = 'organisation-logos'
        and private.is_admin(private.try_uuid((storage.foldername(name))[1])))$p$;
  end if;
end $outer$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
