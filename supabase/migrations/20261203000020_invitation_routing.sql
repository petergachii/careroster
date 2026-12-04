-- =============================================================================
-- 1.1.1 — Invited staff land on their invitation, not on "create an organisation"
--
-- Root cause of the bug: after sign-up the app only knew about an invitation
-- through the `next` query parameter. When that was lost (the confirmation
-- email redirect, a different device, or signing in later from /login), a
-- signed-in user with no membership was sent to organisation onboarding.
--
-- Fix: the server can now ask "does this verified email have open
-- invitations?" and accept one by id, so routing no longer depends on the URL.
-- Accepting by id requires the signed-in account's email to be VERIFIED and to
-- match the invitation, which is the same proof the token link relies on.
--
-- Additive: accept_invitation keeps its signature, messages and behaviour.
-- =============================================================================

-- Shared acceptance step. Caller has already checked who may accept.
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
  end if;

  update public.invitations set accepted_at = now(), accepted_by = p_uid where id = i.id;
  update public.user_profiles set last_active_organisation_id = i.organisation_id where id = p_uid;
  return i.organisation_id;
end $$;

-- Accept with the link token (same rules and messages; now shares the step above).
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
  select * into i from public.invitations where token_hash = private.hash_token(p_token);
  if not found then
    raise exception 'This invitation is not valid' using errcode = 'P0002';
  end if;
  if i.email <> v_email then
    raise exception 'This invitation was sent to a different email address' using errcode = '42501';
  end if;
  return private.complete_invitation(i.id, v_uid);
end $$;

-- Open invitations for the signed-in user's VERIFIED email address.
create or replace function public.my_invitations()
returns table (id uuid, organisation_id uuid, organisation_name text, role_name text,
               invited_by_name text, expires_at timestamptz, already_member boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.organisation_id, coalesce(o.trading_name, o.legal_name), r.name,
         nullif(p.full_name, ''), i.expires_at,
         exists (select 1 from public.organisation_memberships m
                 where m.organisation_id = i.organisation_id and m.user_id = u.id and m.status = 'active')
  from auth.users u
  join public.invitations i on i.email = lower(u.email)
  join public.organisations o on o.id = i.organisation_id
  join public.roles r on r.id = i.role_id and r.active
  left join public.user_profiles p on p.id = i.invited_by
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null
    and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.created_at desc;
$$;

-- Accept from the list above. The verified email is the proof of identity.
create or replace function public.accept_invitation_by_id(p_invitation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_confirmed timestamptz;
  v_inv_email text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_uid;
  select email into v_inv_email from public.invitations where id = p_invitation;
  -- Same answer for "doesn't exist" and "not yours": no probing other invitations.
  if v_inv_email is null or v_inv_email <> v_email then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if v_confirmed is null then
    raise exception 'Confirm your email address first' using errcode = '42501';
  end if;
  return private.complete_invitation(p_invitation, v_uid);
end $$;

revoke all on function public.my_invitations() from public, anon;
revoke all on function public.accept_invitation_by_id(uuid) from public, anon;
grant execute on function public.my_invitations() to authenticated;
grant execute on function public.accept_invitation_by_id(uuid) to authenticated;
revoke all on function private.complete_invitation(uuid, uuid) from public, anon, authenticated;
