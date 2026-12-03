-- CareRoster Phase 1 — 0002: tables, keys, constraints, indexes
--
-- Tenant integrity rule: every organisation-owned table carries
-- organisation_id, and every child row references its parent through a
-- COMPOSITE foreign key (organisation_id, parent_id). The database therefore
-- cannot hold, for example, a shift in Provider A assigned to an employee
-- of Provider B — even if application code or a policy has a bug.

-- ---------------------------------------------------------------------------
-- Organisations (the tenant)
-- ---------------------------------------------------------------------------
create table public.organisations (
  id                uuid primary key default gen_random_uuid(),
  legal_name        text not null check (char_length(legal_name) between 2 and 200),
  trading_name      text check (char_length(trading_name) <= 200),
  abn               char(11) not null check (abn ~ '^[0-9]{11}$'),
  business_email    text not null check (business_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone             text not null check (char_length(phone) between 8 and 20),
  address_line1     text not null,
  address_line2     text,
  suburb            text not null,
  state             text not null check (state in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA')),
  postcode          char(4) not null check (postcode ~ '^[0-9]{4}$'),
  logo_path         text,
  timezone          text not null default 'Australia/Sydney',
  -- Future billing: plan + limits live here so enforcement can be added
  -- without a schema rewrite.
  plan              text not null default 'trial',
  plan_limits       jsonb not null default '{}'::jsonb,
  settings          jsonb not null default '{}'::jsonb,
  primary_admin_id  uuid references auth.users(id) on delete set null,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  archived_at       timestamptz
);
create unique index organisations_abn_key on public.organisations (abn) where archived_at is null;

-- ---------------------------------------------------------------------------
-- User profiles (global, one per auth user — not organisation-owned)
-- ---------------------------------------------------------------------------
create table public.user_profiles (
  id                          uuid primary key references auth.users(id) on delete cascade,
  full_name                   text not null default '',
  phone                       text,
  avatar_path                 text,
  last_active_organisation_id uuid references public.organisations(id) on delete set null,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Memberships: user <-> organisation with a role
-- ---------------------------------------------------------------------------
create table public.organisation_memberships (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  role             public.org_role not null,
  status           public.membership_status not null default 'active',
  invited_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, user_id)
);
create index organisation_memberships_user_idx on public.organisation_memberships (user_id) where status = 'active';

-- ---------------------------------------------------------------------------
-- Participants
-- ---------------------------------------------------------------------------
create table public.participants (
  id                        uuid primary key default gen_random_uuid(),
  organisation_id           uuid not null references public.organisations(id) on delete cascade,
  first_name                text not null check (char_length(first_name) between 1 and 100),
  last_name                 text not null check (char_length(last_name) between 1 and 100),
  preferred_name            text,
  date_of_birth             date not null check (date_of_birth > date '1900-01-01'),
  ndis_number               char(9) check (ndis_number ~ '^[0-9]{9}$'),
  email                     text,
  phone                     text,
  address_line1             text,
  address_line2             text,
  suburb                    text,
  state                     text check (state in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA')),
  postcode                  char(4) check (postcode ~ '^[0-9]{4}$'),
  preferred_communication   public.communication_method,
  service_commencement_date date,
  status                    public.participant_status not null default 'active',
  created_by                uuid references auth.users(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  archived_at               timestamptz,
  unique (organisation_id, id)
);
create unique index participants_ndis_number_key on public.participants (organisation_id, ndis_number) where ndis_number is not null;
create index participants_org_status_idx on public.participants (organisation_id, status) where archived_at is null;

-- Sensitive participant information is split into its own table so that it
-- can carry stricter access rules than the basic profile.
create table public.participant_sensitive_info (
  participant_id            uuid primary key,
  organisation_id           uuid not null,
  important_support_info    text,
  support_requirements      text,
  risk_information          text,
  updated_by                uuid references auth.users(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade
);

create table public.participant_contacts (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  participant_id   uuid not null,
  full_name        text not null,
  relationship     text,
  phone            text,
  email            text,
  is_primary       boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade
);
create index participant_contacts_participant_idx on public.participant_contacts (participant_id);

-- ---------------------------------------------------------------------------
-- Employees (workforce). user_id links an employee record to a login.
-- ---------------------------------------------------------------------------
create table public.employees (
  id                          uuid primary key default gen_random_uuid(),
  organisation_id             uuid not null references public.organisations(id) on delete cascade,
  user_id                     uuid references auth.users(id) on delete set null,
  first_name                  text not null check (char_length(first_name) between 1 and 100),
  last_name                   text not null check (char_length(last_name) between 1 and 100),
  email                       text,
  phone                       text,
  address_line1               text,
  address_line2               text,
  suburb                      text,
  state                       text check (state in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA')),
  postcode                    char(4) check (postcode ~ '^[0-9]{4}$'),
  employment_type             public.employment_type not null default 'casual',
  position                    text,
  commencement_date           date,
  ndis_screening_status       public.check_status not null default 'not_started',
  ndis_screening_number       text,
  ndis_screening_expiry       date,
  wwcc_status                 public.check_status not null default 'not_applicable',
  wwcc_number                 text,
  wwcc_expiry                 date,
  skills                      text[] not null default '{}',
  experience_summary          text,
  preferred_locations         text[] not null default '{}',
  preferred_weekly_hours      numeric(4,1) check (preferred_weekly_hours between 0 and 168),
  status                      public.employee_status not null default 'active',
  created_by                  uuid references auth.users(id) on delete set null,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  deactivated_at              timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, user_id)
);
create index employees_org_status_idx on public.employees (organisation_id, status);
create index employees_user_idx on public.employees (user_id) where user_id is not null;

create table public.participant_preferred_workers (
  organisation_id  uuid not null,
  participant_id   uuid not null,
  employee_id      uuid not null,
  created_at       timestamptz not null default now(),
  primary key (participant_id, employee_id),
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);

create table public.employee_qualifications (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  employee_id      uuid not null,
  name             text not null,
  institution      text,
  completed_on     date,
  document_path    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);
create index employee_qualifications_employee_idx on public.employee_qualifications (employee_id);

-- Certifications and training records (first aid, CPR, other training).
create table public.employee_certifications (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  employee_id      uuid not null,
  kind             public.certification_kind not null,
  name             text not null,
  issuer           text,
  reference_number text,
  issued_on        date,
  expires_on       date check (expires_on is null or issued_on is null or expires_on >= issued_on),
  document_path    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);
create index employee_certifications_employee_idx on public.employee_certifications (employee_id);
create index employee_certifications_expiry_idx on public.employee_certifications (organisation_id, expires_on);

-- Regular weekly availability, in the ORGANISATION's local time.
-- day_of_week: 0 = Sunday ... 6 = Saturday (matches Postgres extract(dow)).
-- An overnight window is stored as two rows (e.g. Fri 22:00-24:00, Sat 00:00-07:00).
create table public.employee_availability (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  employee_id      uuid not null,
  day_of_week      smallint not null check (day_of_week between 0 and 6),
  start_time       time not null,
  end_time         time not null,
  effective_from   date,
  effective_to     date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_time > start_time or end_time = time '00:00'),
  check (effective_to is null or effective_from is null or effective_to >= effective_from),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);
create index employee_availability_employee_idx on public.employee_availability (employee_id, day_of_week);

-- Unavailable dates and leave requests.
create table public.employee_unavailability (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  employee_id      uuid not null,
  kind             public.unavailability_kind not null default 'unavailable',
  starts_at        timestamptz not null,
  ends_at          timestamptz not null check (ends_at > starts_at),
  reason           text,
  status           public.approval_status not null default 'approved',
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade
);
create index employee_unavailability_range_idx on public.employee_unavailability (employee_id, starts_at, ends_at);

-- ---------------------------------------------------------------------------
-- Rostering
-- ---------------------------------------------------------------------------
create table public.shift_recurrences (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  frequency        public.recurrence_frequency not null,
  by_weekday       smallint[] not null default '{}' check (by_weekday <@ array[0,1,2,3,4,5,6]::smallint[]),
  starts_on        date not null,
  ends_on          date,
  occurrence_count integer check (occurrence_count between 1 and 366),
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_on is not null or occurrence_count is not null),
  check (ends_on is null or ends_on >= starts_on),
  unique (organisation_id, id)
);

create table public.shifts (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  title            text not null check (char_length(title) between 1 and 200),
  category         public.shift_category not null,
  status           public.shift_status not null default 'draft',
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  description      text,
  location_name    text,
  address_line1    text,
  suburb           text,
  state            text check (state in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA')),
  postcode         char(4) check (postcode ~ '^[0-9]{4}$'),
  required_workers smallint not null default 1 check (required_workers between 1 and 20),
  recurrence_id    uuid,
  duplicated_from  uuid references public.shifts(id) on delete set null,
  cancelled_at     timestamptz,
  cancelled_reason text,
  created_by       uuid references auth.users(id) on delete set null,
  updated_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '24 hours'),
  check (status <> 'cancelled' or cancelled_at is not null),
  unique (organisation_id, id),
  foreign key (organisation_id, recurrence_id) references public.shift_recurrences (organisation_id, id) on delete set null (recurrence_id)
);
create index shifts_org_time_idx on public.shifts (organisation_id, starts_at);
create index shifts_org_status_idx on public.shifts (organisation_id, status);
create index shifts_recurrence_idx on public.shifts (recurrence_id) where recurrence_id is not null;

-- Participants attending a shift (one for most shifts; several for group activities).
create table public.shift_participants (
  organisation_id  uuid not null,
  shift_id         uuid not null,
  participant_id   uuid not null,
  created_at       timestamptz not null default now(),
  primary key (shift_id, participant_id),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete restrict
);
create index shift_participants_participant_idx on public.shift_participants (participant_id);

-- Internal scheduling notes: visible to administrators and coordinators only.
create table public.shift_internal_notes (
  shift_id         uuid primary key,
  organisation_id  uuid not null,
  notes            text not null default '',
  updated_by       uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade
);

create table public.shift_assignments (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  shift_id          uuid not null,
  employee_id       uuid not null,
  status            public.assignment_status not null,
  offered_at        timestamptz,
  responded_at      timestamptz,
  decline_reason    text,
  -- Conflict override record (only set when warnings were overridden).
  conflicts         jsonb,
  override_reason   text,
  overridden_by     uuid references auth.users(id) on delete set null,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check ((conflicts is null) = (override_reason is null)),
  unique (shift_id, employee_id),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete restrict
);
create index shift_assignments_employee_idx on public.shift_assignments (employee_id, status);

-- ---------------------------------------------------------------------------
-- Notifications (in-app now; channel column ready for email/SMS/push)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null references public.organisations(id) on delete cascade,
  recipient_user_id  uuid not null references auth.users(id) on delete cascade,
  type               public.notification_type not null,
  channel            public.notification_channel not null default 'in_app',
  title              text not null,
  body               text,
  entity_type        text,
  entity_id          uuid,
  read_at            timestamptz,
  delivered_at       timestamptz,
  created_at         timestamptz not null default now()
);
create index notifications_recipient_idx on public.notifications (recipient_user_id, organisation_id, created_at desc);
create index notifications_unread_idx on public.notifications (recipient_user_id) where read_at is null;

-- ---------------------------------------------------------------------------
-- Audit log (append-only; written by triggers only)
-- ---------------------------------------------------------------------------
-- organisation_id deliberately has no foreign key: audit history must
-- survive deletion of the records (or organisation) it describes.
create table public.audit_logs (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  actor_user_id    uuid,
  action           text not null,
  entity_type      text not null,
  entity_id        uuid,
  changes          jsonb,
  reason           text,
  created_at       timestamptz not null default now()
);
create index audit_logs_org_time_idx on public.audit_logs (organisation_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);
