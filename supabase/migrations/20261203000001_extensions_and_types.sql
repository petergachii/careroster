-- CareRoster Phase 1 — 0001: schemas and enumerated types
--
-- `private` holds helper functions used by RLS policies and triggers.
-- It is NOT exposed through the Supabase Data API, so none of these
-- functions can be called directly by a browser client.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- Roles within an organisation. Extend by adding values (never reorder).
create type public.org_role as enum ('administrator', 'coordinator', 'support_worker');

create type public.membership_status as enum ('active', 'invited', 'suspended');

create type public.participant_status as enum ('active', 'inactive', 'discharged');

create type public.communication_method as enum ('phone', 'sms', 'email', 'in_person', 'via_nominee', 'other');

create type public.employment_type as enum ('full_time', 'part_time', 'casual', 'contractor');

create type public.employee_status as enum ('active', 'on_leave', 'inactive');

-- Used for NDIS Worker Screening Check and Working with Children Check.
create type public.check_status as enum ('not_started', 'pending', 'cleared', 'expired', 'barred', 'not_applicable');

create type public.certification_kind as enum ('first_aid', 'cpr', 'manual_handling', 'medication', 'training', 'other');

create type public.unavailability_kind as enum ('unavailable', 'leave');

create type public.approval_status as enum ('pending', 'approved', 'rejected');

create type public.shift_category as enum (
  'community_access', 'personal_care', 'domestic_assistance', 'daily_living_support',
  'transport', 'group_activities', 'overnight_support', 'sleepover', 'active_overnight', 'other'
);

create type public.shift_status as enum (
  'draft', 'open', 'offered', 'assigned', 'accepted', 'declined', 'in_progress', 'completed', 'cancelled'
);

create type public.assignment_status as enum ('offered', 'assigned', 'accepted', 'declined', 'cancelled');

create type public.recurrence_frequency as enum ('daily', 'weekly', 'fortnightly');

create type public.notification_type as enum (
  'shift_assigned', 'shift_changed', 'shift_cancelled', 'shift_offered', 'shift_accepted', 'shift_declined'
);

create type public.notification_channel as enum ('in_app', 'email', 'sms', 'push');
