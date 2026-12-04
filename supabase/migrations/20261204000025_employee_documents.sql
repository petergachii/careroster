-- =============================================================================
-- 1.1.5 — Employee documents
--
-- Documents & credentials for every employee: configurable categories, uploads
-- by the employee or by managers into one system, review, version history.
--
--   document_categories        what can be uploaded and the rules for it
--   employee_documents         one row per uploaded file (a version). A
--                              replacement is a new row pointing at the one it
--                              replaces; nothing is ever overwritten
--   employee_document_events   the history shown on each document
--
-- Files live in the private "employee-documents" bucket at
-- <organisation>/<employee>/<random>.<ext>. There is no public URL: a file can
-- only be read by someone who can see its document row (policy below), and the
-- app hands out short-lived signed links after that check.
--
-- Existing qualifications and certifications stay as records; a document can
-- be attached to one as its evidence.
--
-- "Expired" is not stored: an approved document whose expiry date has passed
-- is expired. Storing it would go stale.
-- =============================================================================

create type public.document_expiry_rule as enum ('required', 'optional', 'none');
create type public.document_status as enum ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'superseded');

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, label, description, sensitive, self_service, sort) values
  ('documents.view',            'Documents', 'View employee documents',     'See employees'' documents and credentials and download them.', true, false, 35),
  ('documents.view_restricted', 'Documents', 'View restricted documents',   'See documents in categories marked restricted, such as police checks.', true, false, 36),
  ('documents.upload',          'Documents', 'Upload for employees',        'Upload and replace documents on an employee''s behalf.', false, false, 37),
  ('documents.review',          'Documents', 'Review documents',            'Approve or reject submitted documents and request replacements.', true, false, 38),
  ('documents.configure',       'Documents', 'Manage document categories',  'Create and change document categories and their expiry, review and visibility rules.', false, false, 39);

-- Location-limited people only see documents of employees at their locations.
create or replace function private.is_scoped_permission(p_key text)
returns boolean language sql immutable set search_path = '' as $$
  select p_key = any (array[
    'shifts.view_all','shifts.manage','shifts.allocate','shifts.override_conflicts',
    'participants.view','participants.manage','participants.view_sensitive',
    'employees.view','availability.view_all','leave.approve',
    'attendance.view_all','attendance.manage','checklists.view_results',
    'notes.view_all','notes.review',
    'documents.view','documents.view_restricted','documents.upload','documents.review']);
$$;

-- System roles: administrators hold everything; coordinators can see, upload
-- and review (restricted documents and categories stay with administrators).
insert into public.role_permissions (organisation_id, role_id, permission_key)
select r.organisation_id, r.id, k
from public.roles r
cross join unnest(array['documents.view','documents.view_restricted','documents.upload','documents.review','documents.configure']) k
where r.system_key = 'administrator'
on conflict do nothing;
insert into public.role_permissions (organisation_id, role_id, permission_key)
select r.organisation_id, r.id, k
from public.roles r
cross join unnest(array['documents.view','documents.upload','documents.review']) k
where r.system_key = 'coordinator'
on conflict do nothing;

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
    'notes.view_all','notes.review',
    'documents.view','documents.upload','documents.review']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;

  select id into v_id from public.roles where organisation_id = p_org and system_key = 'support_worker';
  insert into public.role_permissions (organisation_id, role_id, permission_key)
  select p_org, v_id, k from unnest(array['shifts.respond','availability.manage_own']) k
  where not exists (select 1 from public.role_permissions x where x.role_id = v_id)
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------------
-- Categories
-- ---------------------------------------------------------------------------
create table public.document_categories (
  id                   uuid primary key default gen_random_uuid(),
  organisation_id      uuid not null references public.organisations(id) on delete cascade,
  name                 text not null check (char_length(btrim(name)) between 2 and 80),
  description          text check (description is null or char_length(description) <= 500),
  expiry_rule          public.document_expiry_rule not null default 'optional',
  requires_review      boolean not null default true,
  employee_can_upload  boolean not null default true,
  employee_can_view    boolean not null default true,
  -- Restricted: managers also need documents.view_restricted to see these.
  restricted           boolean not null default false,
  -- Every active employee should hold one (shown as missing otherwise).
  required             boolean not null default false,
  -- Days before expiry that a document counts as expiring soon.
  reminder_days        smallint not null default 30 check (reminder_days between 0 and 365),
  -- Optional link to the credential type the rostering checks understand.
  certification_kind   public.certification_kind,
  active               boolean not null default true,
  sort_order           smallint not null default 100,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (organisation_id, id),
  check (employee_can_view or not employee_can_upload)
);
create unique index document_categories_name_key on public.document_categories (organisation_id, lower(btrim(name)));
alter table public.document_categories enable row level security;
create policy dc_select on public.document_categories for select to authenticated
  using (private.is_member(organisation_id));
grant select on public.document_categories to authenticated;
create trigger set_updated_at before update on public.document_categories for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.document_categories for each row execute function private.audit_row();

-- Starting categories. Providers change them in Settings → Documents.
create or replace function private.seed_document_categories(p_org uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.document_categories
    (organisation_id, name, description, expiry_rule, requires_review, restricted, required, certification_kind, sort_order)
  select p_org, v.name, v.descr, v.rule::public.document_expiry_rule, true, v.restricted, v.required,
         v.kind::public.certification_kind, v.ord
  from (values
    ('NDIS Worker Screening Check', 'Clearance letter or card.', 'required', false, true, null, 10),
    ('Working with Children Check', 'Card front and back.', 'required', false, false, null, 20),
    ('First aid certificate', null, 'required', false, false, 'first_aid', 30),
    ('CPR certificate', null, 'required', false, false, 'cpr', 40),
    ('National police check', null, 'optional', true, false, null, 50),
    ('Driver licence', 'Front and back.', 'required', false, false, null, 60),
    ('Vehicle insurance', null, 'required', false, false, null, 70),
    ('Qualification', 'Certificate or statement of attainment, e.g. Certificate III in Individual Support.', 'none', false, false, null, 80),
    ('Manual handling training', null, 'optional', false, false, 'manual_handling', 90),
    ('Medication training', null, 'optional', false, false, 'medication', 100),
    ('Other training', null, 'optional', false, false, 'training', 110),
    ('Other', null, 'optional', false, false, null, 200)
  ) as v(name, descr, rule, restricted, required, kind, ord)
  on conflict do nothing;
$$;

create or replace function private.on_organisation_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_system_roles(new.id);
  perform private.seed_support_types(new.id);
  perform private.seed_note_sections(new.id);
  perform private.seed_document_categories(new.id);
  return new;
end $$;

select private.seed_document_categories(id) from public.organisations;

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------
create table public.employee_documents (
  id                        uuid primary key default gen_random_uuid(),
  organisation_id           uuid not null,
  employee_id               uuid not null,
  category_id               uuid not null,
  storage_path              text not null unique,
  file_name                 text not null check (char_length(file_name) between 1 and 200),
  mime_type                 text not null check (mime_type in ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes                integer not null check (size_bytes between 1 and 10485760),
  issued_on                 date,
  expires_on                date check (expires_on is null or issued_on is null or expires_on >= issued_on),
  reference_number          text check (reference_number is null or char_length(reference_number) <= 100),
  notes                     text check (notes is null or char_length(notes) <= 1000),
  status                    public.document_status not null default 'draft',
  version                   integer not null default 1,
  replaces_id               uuid,
  certification_id          uuid references public.employee_certifications(id) on delete set null,
  qualification_id          uuid references public.employee_qualifications(id) on delete set null,
  uploaded_by               uuid references auth.users(id) on delete set null,
  uploaded_at               timestamptz not null default now(),
  submitted_at              timestamptz,
  reviewed_by               uuid references auth.users(id) on delete set null,
  reviewed_at               timestamptz,
  review_reason             text,
  replacement_requested_at  timestamptz,
  replacement_requested_by  uuid references auth.users(id) on delete set null,
  replacement_reason        text,
  superseded_at             timestamptz,
  superseded_by_id          uuid,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete cascade,
  foreign key (organisation_id, category_id) references public.document_categories (organisation_id, id),
  foreign key (organisation_id, replaces_id) references public.employee_documents (organisation_id, id),
  foreign key (organisation_id, superseded_by_id) references public.employee_documents (organisation_id, id)
);
create index employee_documents_employee_idx on public.employee_documents (employee_id, category_id);
create index employee_documents_org_status_idx on public.employee_documents (organisation_id, status, expires_on);
create index employee_documents_replaces_idx on public.employee_documents (replaces_id);
-- One pending replacement at a time.
create unique index employee_documents_one_pending_replacement
  on public.employee_documents (replaces_id) where status in ('draft', 'submitted', 'under_review');
alter table public.employee_documents enable row level security;
create trigger set_updated_at before update on public.employee_documents for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.employee_documents for each row execute function private.audit_row();

create table public.employee_document_events (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  document_id      uuid not null,
  action           text not null check (action in ('uploaded', 'submitted', 'review_started', 'approved', 'rejected',
                                                   'replacement_requested', 'superseded', 'details_changed')),
  actor_user_id    uuid references auth.users(id) on delete set null,
  reason           text,
  created_at       timestamptz not null default now(),
  foreign key (organisation_id, document_id) references public.employee_documents (organisation_id, id) on delete cascade
);
create index employee_document_events_doc_idx on public.employee_document_events (document_id, created_at);
alter table public.employee_document_events enable row level security;

-- Categories in the caller's organisations whose documents their employee can see.
create or replace function private.employee_visible_category_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.document_categories c
  where c.employee_can_view
    and c.organisation_id in (select m.organisation_id from public.organisation_memberships m
                              where m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function private.restricted_category_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.document_categories c
  where c.restricted
    and c.organisation_id in (select m.organisation_id from public.organisation_memberships m
                              where m.user_id = (select auth.uid()) and m.status = 'active');
$$;

-- Who can see a document: the employee it belongs to (when the category allows
-- it) and managers with documents.view for that employee (plus
-- documents.view_restricted for restricted categories). Drafts are visible
-- only to whoever uploaded them.
create policy ed_select on public.employee_documents for select to authenticated
  using (
    (status <> 'draft' or uploaded_by = (select auth.uid()))
    and (
      (employee_id in (select private.my_employee_ids())
        and category_id in (select private.employee_visible_category_ids()))
      or (
        ((organisation_id in (select private.orgs_with_permission_unscoped('documents.view')))
          or (employee_id in (select private.scoped_employee_ids('documents.view'))))
        and ((category_id not in (select private.restricted_category_ids()))
          or (organisation_id in (select private.orgs_with_permission_unscoped('documents.view_restricted')))
          or (employee_id in (select private.scoped_employee_ids('documents.view_restricted'))))
      )
    )
  );
grant select on public.employee_documents to authenticated;

create policy ede_select on public.employee_document_events for select to authenticated
  using (document_id in (select d.id from public.employee_documents d));
grant select on public.employee_document_events to authenticated;

-- ---------------------------------------------------------------------------
-- Rules shared by the functions below
-- ---------------------------------------------------------------------------
create or replace function private.document_event(d public.employee_documents, p_action text, p_reason text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.employee_document_events (organisation_id, document_id, action, actor_user_id, reason)
  values (d.organisation_id, d.id, p_action, (select auth.uid()), nullif(btrim(p_reason), ''));
$$;

-- May the caller see documents in this category for this employee as a manager?
create or replace function private.can_manage_documents(p_org uuid, p_key text, p_employee uuid, p_category uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission_for_employee(p_org, p_key, p_employee)
     and (not coalesce((select c.restricted from public.document_categories c where c.id = p_category), false)
          or private.has_permission_for_employee(p_org, 'documents.view_restricted', p_employee));
$$;

-- Is this employee the caller (an active member of the organisation)?
create or replace function private.is_my_employee(p_employee uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_employee in (select private.my_employee_ids());
$$;

-- Can the caller put a file at this storage path? Path: <org>/<employee>/<uuid>.<ext>
create or replace function private.can_upload_document_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_org uuid;
  v_emp uuid;
begin
  if array_length(v_parts, 1) <> 3
     or v_parts[3] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|jpeg)$' then
    return false;
  end if;
  v_org := private.try_uuid(v_parts[1]);
  v_emp := private.try_uuid(v_parts[2]);
  if v_org is null or v_emp is null
     or not exists (select 1 from public.employees e where e.id = v_emp and e.organisation_id = v_org) then
    return false;
  end if;
  return private.is_my_employee(v_emp) or private.has_permission_for_employee(v_org, 'documents.upload', v_emp);
end $$;

create or replace function private.document_path_in_use(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employee_documents where storage_path = p_name);
$$;

-- Reviewers who can see this document, for notifications.
create or replace function private.document_reviewer_ids(d public.employee_documents)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct m.user_id
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.active
  join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = 'documents.review'
  where m.organisation_id = d.organisation_id and m.status = 'active'
    and (m.scope_all or exists (
          select 1 from public.membership_locations ml
          join public.employee_locations el on el.location_id = ml.location_id
          where ml.membership_id = m.id and el.employee_id = d.employee_id))
    and (not (select c.restricted from public.document_categories c where c.id = d.category_id)
         or exists (select 1 from public.role_permissions x where x.role_id = r.id and x.permission_key = 'documents.view_restricted'));
$$;

-- Validate the dates and details for the category; returns them cleaned.
create or replace function private.clean_document_details(p_org uuid, p_category uuid, p jsonb, p_submitting boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.document_categories;
  v_issued date := nullif(p ->> 'issued_on', '')::date;
  v_expires date := nullif(p ->> 'expires_on', '')::date;
  v_today date := (now() at time zone (select timezone from public.organisations where id = p_org))::date;
begin
  select * into c from public.document_categories where id = p_category and organisation_id = p_org;
  if c.expiry_rule = 'none' then v_expires := null; end if;
  if p_submitting and c.expiry_rule = 'required' and v_expires is null then
    raise exception 'Enter the expiry date' using errcode = '22023';
  end if;
  if v_issued is not null and v_issued > v_today then
    raise exception 'The issue date cannot be in the future' using errcode = '22023';
  end if;
  if v_expires is not null and v_issued is not null and v_expires < v_issued then
    raise exception 'The expiry date must be on or after the issue date' using errcode = '22023';
  end if;
  if p_submitting and v_expires is not null and v_expires < v_today then
    raise exception 'This document has already expired. Upload a current one' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'issued_on', v_issued, 'expires_on', v_expires,
    'reference_number', nullif(btrim(coalesce(p ->> 'reference_number', '')), ''),
    'notes', nullif(btrim(coalesce(p ->> 'notes', '')), ''));
end $$;

-- ---------------------------------------------------------------------------
-- Categories (Settings → Documents)
-- ---------------------------------------------------------------------------
create or replace function public.save_document_category(p_org uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_view boolean := coalesce((p ->> 'employee_can_view')::boolean, true);
  v_upload boolean := coalesce((p ->> 'employee_can_upload')::boolean, true) and v_view;
begin
  if not private.has_permission(p_org, 'documents.configure') then
    raise exception 'You do not have permission to manage document categories' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p ->> 'name', ''))) < 2 then
    raise exception 'Enter a name' using errcode = '22023';
  end if;
  if exists (select 1 from public.document_categories
             where organisation_id = p_org and lower(btrim(name)) = lower(btrim(p ->> 'name')) and id is distinct from v_id) then
    raise exception 'A category with this name already exists' using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.document_categories (organisation_id, name, description, expiry_rule, requires_review,
      employee_can_upload, employee_can_view, restricted, required, reminder_days, certification_kind, active, sort_order)
    values (p_org, btrim(p ->> 'name'), nullif(btrim(coalesce(p ->> 'description', '')), ''),
      coalesce(nullif(p ->> 'expiry_rule', ''), 'optional')::public.document_expiry_rule,
      coalesce((p ->> 'requires_review')::boolean, true), v_upload, v_view,
      coalesce((p ->> 'restricted')::boolean, false), coalesce((p ->> 'required')::boolean, false),
      coalesce((p ->> 'reminder_days')::smallint, 30), nullif(p ->> 'certification_kind', '')::public.certification_kind,
      coalesce((p ->> 'active')::boolean, true),
      coalesce((p ->> 'sort_order')::smallint,
               (select coalesce(max(sort_order), 0) + 10 from public.document_categories where organisation_id = p_org)))
    returning id into v_id;
  else
    update public.document_categories set
      name = btrim(p ->> 'name'),
      description = nullif(btrim(coalesce(p ->> 'description', '')), ''),
      expiry_rule = coalesce(nullif(p ->> 'expiry_rule', ''), expiry_rule::text)::public.document_expiry_rule,
      requires_review = coalesce((p ->> 'requires_review')::boolean, requires_review),
      employee_can_upload = v_upload,
      employee_can_view = v_view,
      restricted = coalesce((p ->> 'restricted')::boolean, restricted),
      required = coalesce((p ->> 'required')::boolean, required),
      reminder_days = coalesce((p ->> 'reminder_days')::smallint, reminder_days),
      certification_kind = nullif(p ->> 'certification_kind', '')::public.certification_kind,
      active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id and organisation_id = p_org;
    if not found then raise exception 'Category not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Uploading
-- ---------------------------------------------------------------------------
-- Records an uploaded file as a draft. The app checks the file's contents next,
-- then calls submit_employee_document.
create or replace function public.create_employee_document(
  p_employee uuid, p_category uuid, p_path text, p_file_name text, p jsonb default '{}'::jsonb,
  p_replaces uuid default null, p_certification uuid default null, p_qualification uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e public.employees;
  c public.document_categories;
  o record;
  prev public.employee_documents;
  v_self boolean;
  v_mime text;
  v_size bigint;
  v_ext text := lower(substring(p_path from '\.([a-z]+)$'));
  v_details jsonb;
  v_id uuid;
begin
  select * into e from public.employees where id = p_employee;
  if not found then raise exception 'Employee not found' using errcode = 'P0002'; end if;
  select * into c from public.document_categories where id = p_category and organisation_id = e.organisation_id;
  if not found or not c.active then raise exception 'Choose a document category' using errcode = 'P0002'; end if;

  v_self := private.is_my_employee(e.id);
  if not ((v_self and c.employee_can_upload)
          or private.can_manage_documents(e.organisation_id, 'documents.upload', e.id, c.id)) then
    if v_self then
      raise exception 'Documents in this category are added by your organisation' using errcode = '42501';
    end if;
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;

  -- The file: uploaded by the caller, to this employee's folder, an allowed type and size.
  if p_path is null or split_part(p_path, '/', 1) <> e.organisation_id::text or split_part(p_path, '/', 2) <> e.id::text then
    raise exception 'Upload not found' using errcode = 'P0002';
  end if;
  select ob.owner_id, ob.metadata into o from storage.objects ob where ob.bucket_id = 'employee-documents' and ob.name = p_path;
  if not found or o.owner_id is distinct from (select auth.uid())::text then
    raise exception 'Upload not found' using errcode = 'P0002';
  end if;
  if private.document_path_in_use(p_path) then
    raise exception 'This file is already attached to a document' using errcode = '23505';
  end if;
  v_mime := o.metadata ->> 'mimetype';
  v_size := (o.metadata ->> 'size')::bigint;
  if v_mime is null or v_mime not in ('application/pdf', 'image/png', 'image/jpeg')
     or (v_mime = 'application/pdf' and v_ext <> 'pdf')
     or (v_mime = 'image/png' and v_ext <> 'png')
     or (v_mime = 'image/jpeg' and v_ext not in ('jpg', 'jpeg')) then
    raise exception 'Upload a PDF, PNG or JPG file' using errcode = '22023';
  end if;
  if v_size is null or v_size < 1 or v_size > 10485760 then
    raise exception 'The file must be 10 MB or smaller' using errcode = '22023';
  end if;

  if p_replaces is not null then
    select * into prev from public.employee_documents where id = p_replaces for update;
    if not found or prev.employee_id <> e.id or prev.category_id <> c.id or prev.status in ('draft', 'superseded') then
      raise exception 'The document being replaced was not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.employee_documents where replaces_id = prev.id and status in ('draft', 'submitted', 'under_review')) then
      raise exception 'A replacement for this document is already waiting' using errcode = '23505';
    end if;
  end if;
  if p_certification is not null and not exists (
       select 1 from public.employee_certifications where id = p_certification and employee_id = e.id) then
    raise exception 'Certification not found' using errcode = 'P0002';
  end if;
  if p_qualification is not null and not exists (
       select 1 from public.employee_qualifications where id = p_qualification and employee_id = e.id) then
    raise exception 'Qualification not found' using errcode = 'P0002';
  end if;

  v_details := private.clean_document_details(e.organisation_id, c.id, coalesce(p, '{}'::jsonb), false);
  insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type,
    size_bytes, issued_on, expires_on, reference_number, notes, status, version, replaces_id, certification_id,
    qualification_id, uploaded_by)
  values (e.organisation_id, e.id, c.id, p_path, left(btrim(coalesce(nullif(p_file_name, ''), 'document.' || v_ext)), 200),
    v_mime, v_size, (v_details ->> 'issued_on')::date, (v_details ->> 'expires_on')::date,
    v_details ->> 'reference_number', v_details ->> 'notes', 'draft', coalesce(prev.version, 0) + 1, prev.id,
    p_certification, p_qualification, (select auth.uid()))
  returning id into v_id;
  perform private.document_event(d, 'uploaded') from public.employee_documents d where d.id = v_id;
  return v_id;
end $$;

-- Change a draft's details (only its uploader can).
create or replace function public.update_document_draft(p_document uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.employee_documents; v jsonb;
begin
  select * into d from public.employee_documents where id = p_document for update;
  if not found or d.uploaded_by is distinct from (select auth.uid()) or d.status <> 'draft' then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  v := private.clean_document_details(d.organisation_id, d.category_id, coalesce(p, '{}'::jsonb), false);
  update public.employee_documents
     set issued_on = (v ->> 'issued_on')::date, expires_on = (v ->> 'expires_on')::date,
         reference_number = v ->> 'reference_number', notes = v ->> 'notes'
   where id = d.id;
end $$;

-- Submit a draft. Categories without review, and reviewers uploading for
-- someone else, are approved straight away.
create or replace function public.submit_employee_document(p_document uuid)
returns public.document_status language plpgsql security definer set search_path = '' as $$
declare
  d public.employee_documents;
  c public.document_categories;
  v jsonb;
  v_reviewer boolean;
  v_owner uuid;
begin
  select * into d from public.employee_documents where id = p_document for update;
  if not found or d.uploaded_by is distinct from (select auth.uid()) or d.status <> 'draft' then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  select * into c from public.document_categories where id = d.category_id;
  if not c.active then raise exception 'This document category is no longer in use' using errcode = 'P0001'; end if;
  v := private.clean_document_details(d.organisation_id, d.category_id,
         jsonb_build_object('issued_on', d.issued_on, 'expires_on', d.expires_on,
                            'reference_number', d.reference_number, 'notes', d.notes), true);
  if d.replaces_id is not null and exists (
       select 1 from public.employee_documents
       where replaces_id = d.replaces_id and id <> d.id and status in ('submitted', 'under_review')) then
    raise exception 'A replacement for this document is already waiting' using errcode = '23505';
  end if;

  v_reviewer := private.can_manage_documents(d.organisation_id, 'documents.review', d.employee_id, d.category_id)
                and (not private.is_my_employee(d.employee_id) or private.my_system_role(d.organisation_id) = 'administrator');

  update public.employee_documents set expires_on = (v ->> 'expires_on')::date, submitted_at = now(), status = 'submitted'
   where id = d.id returning * into d;
  perform private.document_event(d, 'submitted');

  if not c.requires_review or v_reviewer then
    update public.employee_documents
       set status = 'approved', reviewed_at = now(),
           reviewed_by = case when c.requires_review then (select auth.uid()) end,
           review_reason = case when c.requires_review then 'Added by a reviewer' else 'This category does not need review' end
     where id = d.id returning * into d;
    perform private.document_event(d, 'approved', d.review_reason);
    perform private.supersede_document(d);
  else
    perform private.notify(d.organisation_id, r, 'document_submitted', 'Document submitted for review',
      c.name || ' · ' || (select first_name || ' ' || last_name from public.employees where id = d.employee_id),
      'employee_document', d.id)
    from private.document_reviewer_ids(d) r;
  end if;

  -- Tell the employee when someone else added a document to their profile.
  if not private.is_my_employee(d.employee_id) and c.employee_can_view then
    select user_id into v_owner from public.employees where id = d.employee_id;
    perform private.notify(d.organisation_id, v_owner, 'document_added', 'A document was added to your profile', c.name,
      'employee_document', d.id);
  end if;
  return d.status;
end $$;

-- When a replacement is approved, the document it replaces is superseded.
create or replace function private.supersede_document(d public.employee_documents)
returns void language plpgsql security definer set search_path = '' as $$
declare prev public.employee_documents;
begin
  if d.replaces_id is null then return; end if;
  update public.employee_documents
     set status = 'superseded', superseded_at = now(), superseded_by_id = d.id
   where id = d.replaces_id and status <> 'superseded'
   returning * into prev;
  if found then perform private.document_event(prev, 'superseded', 'Replaced by version ' || d.version); end if;
end $$;

-- Remove a draft (never submitted). Returns the file path so the app can delete the file.
create or replace function public.delete_document_draft(p_document uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare d public.employee_documents;
begin
  select * into d from public.employee_documents where id = p_document for update;
  if not found or d.uploaded_by is distinct from (select auth.uid()) or d.status <> 'draft' then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  delete from public.employee_documents where id = d.id;
  return d.storage_path;
end $$;

-- ---------------------------------------------------------------------------
-- Review
-- ---------------------------------------------------------------------------
create or replace function public.review_employee_document(p_document uuid, p_decision text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.employee_documents;
  c public.document_categories;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_owner uuid;
  v_name text;
begin
  select * into d from public.employee_documents where id = p_document for update;
  if not found or d.status = 'draft'
     or not private.can_manage_documents(d.organisation_id, 'documents.review', d.employee_id, d.category_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if private.is_my_employee(d.employee_id) and private.my_system_role(d.organisation_id) is distinct from 'administrator' then
    raise exception 'Someone else needs to review your own documents' using errcode = '42501';
  end if;
  select * into c from public.document_categories where id = d.category_id;
  select user_id into v_owner from public.employees where id = d.employee_id;

  if p_decision = 'start_review' then
    if d.status <> 'submitted' then raise exception 'Only submitted documents can be put under review' using errcode = 'P0001'; end if;
    update public.employee_documents set status = 'under_review' where id = d.id returning * into d;
    perform private.document_event(d, 'review_started');

  elsif p_decision = 'approve' then
    if d.status not in ('submitted', 'under_review') then
      raise exception 'Only submitted documents can be approved' using errcode = 'P0001';
    end if;
    if c.expiry_rule = 'required' and d.expires_on is null then
      raise exception 'This category needs an expiry date' using errcode = '22023';
    end if;
    update public.employee_documents
       set status = 'approved', reviewed_by = (select auth.uid()), reviewed_at = now(), review_reason = v_reason
     where id = d.id returning * into d;
    perform private.document_event(d, 'approved', v_reason);
    perform private.supersede_document(d);
    perform private.notify(d.organisation_id, v_owner, 'document_approved', 'Document approved', c.name, 'employee_document', d.id);

  elsif p_decision = 'reject' then
    if d.status not in ('submitted', 'under_review') then
      raise exception 'Only submitted documents can be rejected' using errcode = 'P0001';
    end if;
    if char_length(coalesce(v_reason, '')) < 5 then
      raise exception 'Give a reason (at least 5 characters)' using errcode = '22023';
    end if;
    update public.employee_documents
       set status = 'rejected', reviewed_by = (select auth.uid()), reviewed_at = now(), review_reason = v_reason
     where id = d.id returning * into d;
    perform private.document_event(d, 'rejected', v_reason);
    perform private.notify(d.organisation_id, v_owner, 'document_rejected', 'Document not accepted',
      c.name || ' · ' || v_reason, 'employee_document', d.id);

  elsif p_decision = 'request_replacement' then
    if d.status not in ('approved', 'rejected') then
      raise exception 'Ask for a replacement of an approved or rejected document' using errcode = 'P0001';
    end if;
    if char_length(coalesce(v_reason, '')) < 5 then
      raise exception 'Give a reason (at least 5 characters)' using errcode = '22023';
    end if;
    update public.employee_documents
       set replacement_requested_at = now(), replacement_requested_by = (select auth.uid()), replacement_reason = v_reason
     where id = d.id returning * into d;
    perform private.document_event(d, 'replacement_requested', v_reason);
    perform private.notify(d.organisation_id, v_owner, 'document_replacement_requested', 'Please upload a new document',
      c.name || ' · ' || v_reason, 'employee_document', d.id);
  else
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Storage: private bucket, no overwrites, readable only through a visible row
-- ---------------------------------------------------------------------------
do $outer$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('employee-documents', 'employee-documents', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                   allowed_mime_types = excluded.allowed_mime_types;

    execute $p$create policy "employee documents: upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'employee-documents' and private.can_upload_document_file(name))$p$;
    -- Reading needs the document row to be visible to the caller (its RLS
    -- applies here); uploaders also see their own files that no document uses.
    execute $p$create policy "employee documents: read" on storage.objects for select to authenticated
      using (bucket_id = 'employee-documents'
        and (name in (select d.storage_path from public.employee_documents d)
             or (owner_id = (select auth.uid())::text and not private.document_path_in_use(name))))$p$;
    -- Uploaders may remove their own file only while no document uses it.
    execute $p$create policy "employee documents: remove unused" on storage.objects for delete to authenticated
      using (bucket_id = 'employee-documents'
        and owner_id = (select auth.uid())::text
        and not private.document_path_in_use(name))$p$;
  end if;
end $outer$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.save_document_category(uuid, jsonb) from public, anon;
revoke all on function public.create_employee_document(uuid, uuid, text, text, jsonb, uuid, uuid, uuid) from public, anon;
revoke all on function public.update_document_draft(uuid, jsonb) from public, anon;
revoke all on function public.submit_employee_document(uuid) from public, anon;
revoke all on function public.delete_document_draft(uuid) from public, anon;
revoke all on function public.review_employee_document(uuid, text, text) from public, anon;
grant execute on function public.save_document_category(uuid, jsonb) to authenticated;
grant execute on function public.create_employee_document(uuid, uuid, text, text, jsonb, uuid, uuid, uuid) to authenticated;
grant execute on function public.update_document_draft(uuid, jsonb) to authenticated;
grant execute on function public.submit_employee_document(uuid) to authenticated;
grant execute on function public.delete_document_draft(uuid) to authenticated;
grant execute on function public.review_employee_document(uuid, text, text) to authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
