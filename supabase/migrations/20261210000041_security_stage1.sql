-- =============================================================================
-- 1.2.5 — Security fixes (stage 1)
--
-- 1. Audit evidence is append-only: public.audit_logs and
--    private.security_events refuse UPDATE, DELETE and TRUNCATE for every
--    role, including definer functions (platform audit events already did).
-- 2. Accepting an invitation always requires the signed-in account's email
--    to match the invitation and to be verified, whichever path is used.
-- 3. Account security events (a password change) are recorded for the
--    signed-in user only, from a fixed list of kinds.
--
-- Additive: no data changes; one function replaced with the same signature.
-- =============================================================================

-- 1. Append-only audit evidence ----------------------------------------------
create or replace function private.audit_evidence_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Audit records cannot be changed or deleted' using errcode = '42501';
end $$;

create trigger audit_logs_no_change before update or delete on public.audit_logs
  for each row execute function private.audit_evidence_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.audit_evidence_immutable();
create trigger security_events_no_change before update or delete on private.security_events
  for each row execute function private.audit_evidence_immutable();
create trigger security_events_no_truncate before truncate on private.security_events
  for each statement execute function private.audit_evidence_immutable();

-- 2. Verified email on every invitation acceptance -----------------------------
create or replace function private.complete_invitation(p_invitation uuid, p_uid uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i public.invitations;
  v_membership uuid;
  v_email text;
  v_confirmed timestamptz;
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
  -- Every acceptance path (token link or the verified-email list) ends here,
  -- so the account's own email must match the invitation and be verified.
  select lower(u.email), u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = p_uid;
  if v_email is null or v_email <> lower(i.email) then
    raise exception 'This invitation was sent to a different email address' using errcode = '42501';
  end if;
  if v_confirmed is null then
    raise exception 'Confirm your email address first' using errcode = '42501';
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

  -- Location access chosen on the invitation.
  update public.organisation_memberships set scope_all = i.scope_all
   where organisation_id = i.organisation_id and user_id = p_uid
   returning id into v_membership;
  delete from public.membership_locations where membership_id = v_membership;
  if not i.scope_all then
    insert into public.membership_locations (organisation_id, membership_id, location_id)
    select i.organisation_id, v_membership, l.id
      from public.service_locations l
     where l.organisation_id = i.organisation_id and l.id = any (i.scope_location_ids);
    -- Their employee record belongs to the same locations, so the people who
    -- roster those locations can see them.
    insert into public.employee_locations (organisation_id, employee_id, location_id)
    select i.organisation_id, e.id, l.id
      from public.employees e
      join public.service_locations l on l.organisation_id = i.organisation_id and l.id = any (i.scope_location_ids)
     where e.organisation_id = i.organisation_id and e.user_id = p_uid
    on conflict do nothing;
  end if;

  update public.invitations set accepted_at = now(), accepted_by = p_uid where id = i.id;
  update public.user_profiles set last_active_organisation_id = i.organisation_id where id = p_uid;
  return i.organisation_id;
end $$;

-- 3. Account security events -------------------------------------------------
create or replace function public.record_account_security_event(p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_prefix text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('password_changed') then
    raise exception 'Invalid event' using errcode = '22023';
  end if;
  v_prefix := left(encode(pg_catalog.sha256(convert_to(v_uid::text, 'UTF8')), 'hex'), 12);
  -- One entry per person and kind per minute.
  if exists (select 1 from private.security_events
             where kind = p_kind and key_prefix = v_prefix and created_at > now() - interval '1 minute') then
    return;
  end if;
  insert into private.security_events (kind, key_prefix, detail)
  values (p_kind, v_prefix, jsonb_build_object('user_id', v_uid));
end $$;

revoke all on function public.record_account_security_event(text) from public, anon;
grant execute on function public.record_account_security_event(text) to authenticated;
revoke all on function private.audit_evidence_immutable() from public, anon, authenticated;
revoke all on function private.complete_invitation(uuid, uuid) from public, anon, authenticated;
