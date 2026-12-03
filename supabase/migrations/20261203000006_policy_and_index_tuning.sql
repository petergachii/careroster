-- CareRoster Phase 1 — 0006: performance tuning from the Supabase advisors
--
-- 1. `for all` write policies also apply to SELECT, so tables with a separate
--    select policy ran two permissive policies per read. Split them into
--    explicit insert / update / delete policies. Access rules are unchanged.
-- 2. Index the composite tenant foreign keys (organisation_id, parent_id),
--    which RLS joins and cascading deletes use.

-- --- participant_sensitive_info -------------------------------------------
drop policy psi_write on public.participant_sensitive_info;
create policy psi_insert on public.participant_sensitive_info for insert to authenticated with check (private.is_manager(organisation_id));
create policy psi_update on public.participant_sensitive_info for update to authenticated using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
create policy psi_delete on public.participant_sensitive_info for delete to authenticated using (private.is_manager(organisation_id));

-- --- participant_contacts --------------------------------------------------
drop policy pc_write on public.participant_contacts;
create policy pc_insert on public.participant_contacts for insert to authenticated with check (private.is_manager(organisation_id));
create policy pc_update on public.participant_contacts for update to authenticated using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
create policy pc_delete on public.participant_contacts for delete to authenticated using (private.is_manager(organisation_id));

-- --- participant_preferred_workers ----------------------------------------
drop policy ppw_write on public.participant_preferred_workers;
create policy ppw_insert on public.participant_preferred_workers for insert to authenticated with check (private.is_manager(organisation_id));
create policy ppw_update on public.participant_preferred_workers for update to authenticated using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
create policy ppw_delete on public.participant_preferred_workers for delete to authenticated using (private.is_manager(organisation_id));

-- --- employee_qualifications ----------------------------------------------
drop policy eq_write on public.employee_qualifications;
create policy eq_insert on public.employee_qualifications for insert to authenticated with check (private.is_admin(organisation_id));
create policy eq_update on public.employee_qualifications for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy eq_delete on public.employee_qualifications for delete to authenticated using (private.is_admin(organisation_id));

-- --- employee_certifications ----------------------------------------------
drop policy ec_write on public.employee_certifications;
create policy ec_insert on public.employee_certifications for insert to authenticated with check (private.is_admin(organisation_id));
create policy ec_update on public.employee_certifications for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy ec_delete on public.employee_certifications for delete to authenticated using (private.is_admin(organisation_id));

-- --- employee_availability (admins, or the worker for their own rows) -----
drop policy ea_write on public.employee_availability;
create policy ea_insert on public.employee_availability for insert to authenticated
  with check (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy ea_update on public.employee_availability for update to authenticated
  using (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id))
  with check (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id));
create policy ea_delete on public.employee_availability for delete to authenticated
  using (private.is_admin(organisation_id) or employee_id = private.current_employee_id(organisation_id));

-- --- shift_participants ----------------------------------------------------
drop policy sp_write on public.shift_participants;
create policy sp_insert on public.shift_participants for insert to authenticated with check (private.is_manager(organisation_id));
create policy sp_update on public.shift_participants for update to authenticated using (private.is_manager(organisation_id)) with check (private.is_manager(organisation_id));
create policy sp_delete on public.shift_participants for delete to authenticated using (private.is_manager(organisation_id));

-- --- Composite tenant foreign-key indexes ---------------------------------
create index participant_contacts_org_participant_idx  on public.participant_contacts (organisation_id, participant_id);
create index participant_sensitive_info_org_idx         on public.participant_sensitive_info (organisation_id, participant_id);
create index ppw_org_participant_idx                    on public.participant_preferred_workers (organisation_id, participant_id);
create index ppw_org_employee_idx                       on public.participant_preferred_workers (organisation_id, employee_id);
create index employee_qualifications_org_employee_idx   on public.employee_qualifications (organisation_id, employee_id);
create index employee_certifications_org_employee_idx   on public.employee_certifications (organisation_id, employee_id);
create index employee_availability_org_employee_idx     on public.employee_availability (organisation_id, employee_id);
create index employee_unavailability_org_employee_idx   on public.employee_unavailability (organisation_id, employee_id);
create index shifts_org_recurrence_idx                  on public.shifts (organisation_id, recurrence_id) where recurrence_id is not null;
create index shift_participants_org_shift_idx           on public.shift_participants (organisation_id, shift_id);
create index shift_participants_org_participant_idx     on public.shift_participants (organisation_id, participant_id);
create index shift_internal_notes_org_shift_idx         on public.shift_internal_notes (organisation_id, shift_id);
create index shift_assignments_org_shift_idx            on public.shift_assignments (organisation_id, shift_id);
create index shift_assignments_org_employee_idx         on public.shift_assignments (organisation_id, employee_id);
create index notifications_org_idx                      on public.notifications (organisation_id);
create index user_profiles_last_org_idx                 on public.user_profiles (last_active_organisation_id);
