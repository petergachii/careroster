-- 0012 Cover the remaining foreign keys to auth.users / shifts (Supabase
-- advisor "unindexed_foreign_keys"). They matter when a user account or a
-- shift is deleted: Postgres must find referencing rows to set them to null.
-- Partial indexes keep them small because most of these columns are null or rare.
create index if not exists employee_unavailability_reviewed_by_idx on public.employee_unavailability (reviewed_by) where reviewed_by is not null;
create index if not exists employees_created_by_idx on public.employees (created_by) where created_by is not null;
create index if not exists invitations_accepted_by_idx on public.invitations (accepted_by) where accepted_by is not null;
create index if not exists invitations_invited_by_idx on public.invitations (invited_by) where invited_by is not null;
create index if not exists organisation_memberships_invited_by_idx on public.organisation_memberships (invited_by) where invited_by is not null;
create index if not exists organisations_created_by_idx on public.organisations (created_by) where created_by is not null;
create index if not exists organisations_primary_admin_idx on public.organisations (primary_admin_id) where primary_admin_id is not null;
create index if not exists participant_sensitive_info_updated_by_idx on public.participant_sensitive_info (updated_by) where updated_by is not null;
create index if not exists participants_created_by_idx on public.participants (created_by) where created_by is not null;
create index if not exists shift_assignments_created_by_idx on public.shift_assignments (created_by) where created_by is not null;
create index if not exists shift_assignments_overridden_by_idx on public.shift_assignments (overridden_by) where overridden_by is not null;
create index if not exists shift_internal_notes_updated_by_idx on public.shift_internal_notes (updated_by) where updated_by is not null;
create index if not exists shift_recurrences_created_by_idx on public.shift_recurrences (created_by) where created_by is not null;
create index if not exists shifts_created_by_idx on public.shifts (created_by) where created_by is not null;
create index if not exists shifts_duplicated_from_idx on public.shifts (duplicated_from) where duplicated_from is not null;
create index if not exists shifts_updated_by_idx on public.shifts (updated_by) where updated_by is not null;
