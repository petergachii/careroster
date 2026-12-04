-- =============================================================================
-- 1.1.3 — Staff who join through an invitation appear in Employees
--
-- An account (organisation membership) and an employee record are separate:
-- the employee record is what gets rostered. Invitations sent from Settings →
-- Users created the account only, so a support worker who joined that way
-- could sign in but did not appear in Employees and could not be rostered.
--
-- Now: anyone who joins with a worker-app role gets an employee record
-- (an existing unlinked record with the same email is linked instead of
-- duplicated), and administrators can add any other member to Employees.
-- Existing worker-app members without a record are backfilled.
-- =============================================================================

-- Link or create the employee record for a member. Returns its id.
create or replace function private.ensure_employee_for_member(p_org uuid, p_uid uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_email text;
  v_name text;
  v_first text;
  v_last text;
begin
  select id into v_id from public.employees where organisation_id = p_org and user_id = p_uid;
  if v_id is not null then return v_id; end if;

  select lower(u.email), nullif(btrim(p.full_name), '') into v_email, v_name
    from auth.users u left join public.user_profiles p on p.id = u.id where u.id = p_uid;
  if v_email is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  -- An existing record for the same person (added by email, never linked).
  select id into v_id from public.employees
   where organisation_id = p_org and user_id is null and lower(email) = v_email
   order by created_at limit 1;
  if v_id is not null then
    update public.employees set user_id = p_uid where id = v_id;
    return v_id;
  end if;

  v_name := coalesce(v_name, split_part(v_email, '@', 1));
  v_first := left(split_part(v_name, ' ', 1), 100);
  v_last := left(nullif(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''), 100);
  insert into public.employees (organisation_id, user_id, first_name, last_name, email, created_by)
  values (p_org, p_uid, v_first, coalesce(v_last, '-'), v_email, (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

create or replace function private.complete_invitation(p_invitation uuid, p_uid uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare i public.invitations;
begin
  select * into i from public.invitations where id = p_invitation for update;
  if not found then
    raise exception 'This invitation is not valid' using errcode = 'P0002';
  end if;
  -- Checked under a row lock, so two simultaneous requests cannot both succeed.
  if i.revoked_at is not null then
    raise exception 'This invitation is not valid' using errcode = 'P0002';
  end if;
  if i.accepted_at is not null then
    raise exception 'This invitation has already been used' using errcode = 'P0001';
  end if;
  if i.expires_at < now() then
    raise exception 'This invitation has expired' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.roles where id = i.role_id and active) then
    raise exception 'The role on this invitation is no longer available. Ask for a new invitation.' using errcode = 'P0001';
  end if;

  perform set_config('app.audit_reason', 'Invitation accepted', true);
  -- The role was checked against the inviter when the invitation was created.
  perform set_config('app.role_grant', 'invitation', true);
  insert into public.organisation_memberships (organisation_id, user_id, role, role_id, status, invited_by)
  values (i.organisation_id, p_uid, i.role, i.role_id, 'active', i.invited_by)
  on conflict (organisation_id, user_id) do update set role_id = excluded.role_id, status = 'active';
  perform set_config('app.role_grant', '', true);

  if i.employee_id is not null then
    update public.employees set user_id = p_uid
     where id = i.employee_id and organisation_id = i.organisation_id and user_id is null;
  elsif i.role = 'support_worker' then
    -- People who use the worker app are rostered, so they need an employee
    -- record. Link a matching one or create it.
    perform private.ensure_employee_for_member(i.organisation_id, p_uid);
  end if;

  update public.invitations set accepted_at = now(), accepted_by = p_uid where id = i.id;
  update public.user_profiles set last_active_organisation_id = i.organisation_id where id = p_uid;
  return i.organisation_id;
end $$;


-- Settings → Users: add a member who is not yet in Employees.
create or replace function public.add_member_as_employee(p_membership uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.organisation_memberships;
begin
  select * into m from public.organisation_memberships where id = p_membership;
  if not found or not private.has_permission(m.organisation_id, 'employees.manage') then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if m.status <> 'active' then
    raise exception 'Restore this person''s access first' using errcode = 'P0001';
  end if;
  perform set_config('app.audit_reason', 'Added from Users', true);
  return private.ensure_employee_for_member(m.organisation_id, m.user_id);
end $$;

-- Members list also says whether each person has an employee record.
drop function public.list_members(uuid);
create function public.list_members(p_org uuid)
returns table (membership_id uuid, user_id uuid, full_name text, email text, role public.org_role,
               status public.membership_status, joined_at timestamptz, role_id uuid, role_name text,
               employee_id uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, m.user_id, p.full_name, u.email::text, m.role, m.status, m.created_at, m.role_id, r.name, e.id
  from public.organisation_memberships m
  join auth.users u on u.id = m.user_id
  join public.roles r on r.id = m.role_id
  left join public.user_profiles p on p.id = m.user_id
  left join public.employees e on e.organisation_id = m.organisation_id and e.user_id = m.user_id
  where m.organisation_id = p_org
    and private.has_any_permission(p_org, array['users.manage','shifts.view_all'])
  order by m.status, p.full_name;
$$;
revoke all on function public.list_members(uuid) from public, anon;
grant execute on function public.list_members(uuid) to authenticated;

revoke all on function public.add_member_as_employee(uuid) from public, anon;
grant execute on function public.add_member_as_employee(uuid) to authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from public, anon, authenticated;

-- Backfill: worker-app members who joined without an employee record.
select private.ensure_employee_for_member(m.organisation_id, m.user_id)
  from public.organisation_memberships m
 where m.status = 'active' and m.role = 'support_worker'
   and not exists (select 1 from public.employees e where e.organisation_id = m.organisation_id and e.user_id = m.user_id);
