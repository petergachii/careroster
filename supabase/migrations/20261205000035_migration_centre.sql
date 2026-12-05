-- =============================================================================
-- 1.2.2 — Migration Centre (Release C): employees and participants
--
-- Data from another system goes through staging first and never straight
-- into live tables:
--
--   upload    the browser reads the CSV or Excel file and sends its rows here
--             as plain text (migration_add_rows); nothing is interpreted yet
--   mapping   the person confirms which column holds which field (suggested
--             by the app, each with a method and confidence); uncertain
--             suggestions must be confirmed, and columns left unmapped must
--             be acknowledged, so nothing is dropped silently
--   validate  every row is cleaned and checked here, in the database, and
--             compared with existing records for duplicates (never merged)
--   approve   a person approves the import
--   import    valid rows are created in chunks, each record tagged with the
--             batch (source_batch_id); the result is reconciled by count
--   rollback  removes only records from this batch that nobody has changed
--             or used since; anything else is kept and listed
--
-- Staged rows hold personal information, so only people with the new
-- data.import permission can see them, and the raw rows are purged 30 days
-- after a batch finishes (the record IDs stay, so rollback still works).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, label, description, sensitive, self_service, sort) values
  ('data.import', 'Organisation', 'Import data (Migration Centre)',
   'Upload employee and participant spreadsheets from another system, review them and import or roll them back. Also needs the manage permission for what is imported.',
   true, false, 76);

insert into public.role_permissions (organisation_id, role_id, permission_key)
select r.organisation_id, r.id, 'data.import' from public.roles r
where r.system_key = 'administrator'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Types and tables
-- ---------------------------------------------------------------------------
create type public.migration_entity as enum ('employees', 'participants');
create type public.migration_batch_status as enum (
  'uploading', 'mapping', 'validating', 'ready', 'importing', 'imported', 'rolling_back', 'rolled_back', 'cancelled');
create type public.migration_row_status as enum (
  'pending', 'valid', 'invalid', 'duplicate', 'imported', 'skipped', 'failed', 'rolled_back', 'kept');

create table public.migration_batches (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null references public.organisations(id) on delete cascade,
  entity             public.migration_entity not null,
  source_file_name   text not null check (char_length(source_file_name) between 1 and 200),
  source_kind        text not null check (source_kind in ('csv', 'xlsx')),
  source_sheet       text check (source_sheet is null or char_length(source_sheet) <= 100),
  header             jsonb not null check (jsonb_typeof(header) = 'array'),
  mapping            jsonb not null default '{}'::jsonb,
  options            jsonb not null default '{}'::jsonb,
  status             public.migration_batch_status not null default 'uploading',
  row_count          integer not null default 0,
  valid_count        integer not null default 0,
  invalid_count      integer not null default 0,
  duplicate_count    integer not null default 0,
  imported_count     integer not null default 0,
  skipped_count      integer not null default 0,
  failed_count       integer not null default 0,
  rolled_back_count  integer not null default 0,
  kept_count         integer not null default 0,
  reconciliation     jsonb,
  created_by         uuid references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  validated_at       timestamptz,
  approved_by        uuid references auth.users(id) on delete set null,
  approved_at        timestamptz,
  imported_at        timestamptz,
  rolled_back_by     uuid references auth.users(id) on delete set null,
  rolled_back_at     timestamptz,
  rollback_reason    text,
  retain_until       timestamptz,
  purged_at          timestamptz,
  unique (organisation_id, id)
);
create index migration_batches_org_idx on public.migration_batches (organisation_id, created_at desc);

create table public.migration_rows (
  organisation_id           uuid not null,
  batch_id                  uuid not null,
  row_number                integer not null check (row_number >= 1),
  raw                       jsonb,                 -- the cells as text; purged after retention
  mapped                    jsonb,                 -- cleaned values by field; purged after retention
  errors                    jsonb not null default '[]'::jsonb,
  warnings                  jsonb not null default '[]'::jsonb,
  status                    public.migration_row_status not null default 'pending',
  duplicate_kind            text check (duplicate_kind in ('hard', 'soft')),
  duplicate_reason          text,
  duplicate_record_id       uuid,
  duplicate_row             integer,
  decision                  text not null default 'import' check (decision in ('import', 'skip')),
  created_record_id         uuid,
  created_record_updated_at timestamptz,
  note                      text,
  primary key (batch_id, row_number),
  foreign key (organisation_id, batch_id) references public.migration_batches (organisation_id, id) on delete cascade
);
create index migration_rows_status_idx on public.migration_rows (batch_id, status);

create table public.migration_templates (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  entity           public.migration_entity not null,
  name             text not null check (char_length(btrim(name)) between 2 and 80),
  -- field -> source column heading (headings, not positions, so a template
  -- works for the next export from the same system)
  mapping          jsonb not null check (jsonb_typeof(mapping) = 'object'),
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id)
);
create unique index migration_templates_name_key on public.migration_templates (organisation_id, entity, lower(btrim(name)));

-- Imported records remember where they came from (additive, nullable).
alter table public.employees    add column source_batch_id uuid, add column source_reference text
  check (source_reference is null or char_length(source_reference) between 1 and 100);
alter table public.participants add column source_batch_id uuid, add column source_reference text
  check (source_reference is null or char_length(source_reference) between 1 and 100);
alter table public.employees
  add constraint employees_source_batch_fkey foreign key (organisation_id, source_batch_id)
  references public.migration_batches (organisation_id, id);
alter table public.participants
  add constraint participants_source_batch_fkey foreign key (organisation_id, source_batch_id)
  references public.migration_batches (organisation_id, id);
create unique index employees_source_reference_key on public.employees (organisation_id, lower(source_reference)) where source_reference is not null;
create unique index participants_source_reference_key on public.participants (organisation_id, lower(source_reference)) where source_reference is not null;
create index employees_source_batch_idx on public.employees (source_batch_id) where source_batch_id is not null;
create index participants_source_batch_idx on public.participants (source_batch_id) where source_batch_id is not null;

alter table public.migration_batches enable row level security;
alter table public.migration_rows enable row level security;
alter table public.migration_templates enable row level security;
create policy mb_select on public.migration_batches for select to authenticated
  using (organisation_id in (select private.orgs_with_permission_unscoped('data.import')));
create policy mr_select on public.migration_rows for select to authenticated
  using (organisation_id in (select private.orgs_with_permission_unscoped('data.import')));
create policy mt_select on public.migration_templates for select to authenticated
  using (organisation_id in (select private.orgs_with_permission_unscoped('data.import')));
-- Changes only through the functions below.
grant select on public.migration_batches, public.migration_rows, public.migration_templates to authenticated;

create trigger set_updated_at before update on public.migration_batches for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.migration_templates for each row execute function private.set_updated_at();
create trigger audit after insert or update on public.migration_batches for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.migration_templates for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- Fields that can be imported, and how each is cleaned
-- ---------------------------------------------------------------------------
create or replace function private.migration_fields(p_entity public.migration_entity)
returns table (field text, kind text, required boolean, max_len integer)
language sql immutable set search_path = '' as $$
  select f.field, f.kind, f.required, f.max_len
  from (values
    ('employees', 'source_reference', 'text', false, 100),
    ('employees', 'first_name', 'name', true, 100),
    ('employees', 'last_name', 'name', true, 100),
    ('employees', 'email', 'email', false, 254),
    ('employees', 'phone', 'phone', false, 20),
    ('employees', 'address_line1', 'text', false, 200),
    ('employees', 'address_line2', 'text', false, 200),
    ('employees', 'suburb', 'text', false, 100),
    ('employees', 'state', 'state', false, 3),
    ('employees', 'postcode', 'postcode', false, 4),
    ('employees', 'employment_type', 'employment_type', false, 20),
    ('employees', 'position', 'text', false, 100),
    ('employees', 'commencement_date', 'date', false, 10),
    ('employees', 'ndis_screening_status', 'check_status', false, 20),
    ('employees', 'ndis_screening_number', 'text', false, 40),
    ('employees', 'ndis_screening_expiry', 'date', false, 10),
    ('employees', 'wwcc_status', 'check_status', false, 20),
    ('employees', 'wwcc_number', 'text', false, 40),
    ('employees', 'wwcc_expiry', 'date', false, 10),
    ('employees', 'status', 'employee_status', false, 20),
    ('participants', 'source_reference', 'text', false, 100),
    ('participants', 'first_name', 'name', true, 100),
    ('participants', 'last_name', 'name', true, 100),
    ('participants', 'preferred_name', 'text', false, 100),
    ('participants', 'date_of_birth', 'birth_date', true, 10),
    ('participants', 'ndis_number', 'ndis_number', false, 9),
    ('participants', 'email', 'email', false, 254),
    ('participants', 'phone', 'phone', false, 20),
    ('participants', 'address_line1', 'text', false, 200),
    ('participants', 'address_line2', 'text', false, 200),
    ('participants', 'suburb', 'text', false, 100),
    ('participants', 'state', 'state', false, 3),
    ('participants', 'postcode', 'postcode', false, 4),
    ('participants', 'service_commencement_date', 'date', false, 10),
    ('participants', 'status', 'participant_status', false, 20)
  ) as f (entity, field, kind, required, max_len)
  where f.entity = p_entity::text;
$$;

-- Dates as Australians write them (day first) or ISO. Returns null when the
-- text is not a real date; two-digit years are refused as ambiguous.
create or replace function private.import_date(p text)
returns date language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(coalesce(p, ''));
  m text[];
begin
  if v = '' then return null; end if;
  m := regexp_match(v, '^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][0-9:.]+Z?)?$');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  m := regexp_match(v, '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$');
  if m is not null then return make_date(m[3]::int, m[2]::int, m[1]::int); end if;
  m := regexp_match(lower(v), '^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{4})$');
  if m is not null then
    return make_date(m[3]::int,
      array_position(array['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'], m[2]), m[1]::int);
  end if;
  return null;
exception when others then
  return null;
end $$;

-- Clean one value. Returns {"v": value} or {"e": error} plus optional {"w": warning}.
create or replace function private.migration_clean(p_kind text, p_value text, p_max integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v text := btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g'));
  l text;
  d date;
  w text;
begin
  if v = '' then return jsonb_build_object('v', null); end if;
  l := lower(v);
  case p_kind
    when 'name' then
      if char_length(v) > p_max then return jsonb_build_object('e', format('Longer than %s characters', p_max)); end if;
      return jsonb_build_object('v', v);
    when 'text' then
      if char_length(v) > p_max then return jsonb_build_object('e', format('Longer than %s characters', p_max)); end if;
      return jsonb_build_object('v', v);
    when 'email' then
      if l !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(l) > 254 then
        return jsonb_build_object('e', 'Not a valid email address');
      end if;
      return jsonb_build_object('v', l);
    when 'phone' then
      v := regexp_replace(v, '[\s().-]', '', 'g');
      if v ~ '^[2-9][0-9]{8}$' then
        v := '0' || v;
        w := 'Leading zero added to the phone number (spreadsheets often drop it)';
      end if;
      if v !~ '^\+?[0-9]{8,12}$' then return jsonb_build_object('e', 'Not a valid phone number'); end if;
      return jsonb_strip_nulls(jsonb_build_object('v', v, 'w', w));
    when 'state' then
      v := case l
        when 'victoria' then 'VIC' when 'new south wales' then 'NSW' when 'queensland' then 'QLD'
        when 'south australia' then 'SA' when 'western australia' then 'WA' when 'tasmania' then 'TAS'
        when 'northern territory' then 'NT' when 'australian capital territory' then 'ACT'
        else upper(v) end;
      if v not in ('ACT','NSW','NT','QLD','SA','TAS','VIC','WA') then
        return jsonb_build_object('e', 'Not an Australian state or territory');
      end if;
      return jsonb_build_object('v', v);
    when 'postcode' then
      if v ~ '^[0-9]{3}$' then
        v := '0' || v;
        w := 'Leading zero added to the postcode (spreadsheets often drop it)';
      end if;
      if v !~ '^[0-9]{4}$' then return jsonb_build_object('e', 'Postcodes are 4 digits'); end if;
      return jsonb_strip_nulls(jsonb_build_object('v', v, 'w', w));
    when 'date', 'birth_date' then
      d := private.import_date(v);
      if d is null then return jsonb_build_object('e', 'Not a date (use DD/MM/YYYY or YYYY-MM-DD)'); end if;
      if d <= date '1900-01-01' or d > date '2200-01-01' then return jsonb_build_object('e', 'Date is out of range'); end if;
      if p_kind = 'birth_date' and d > current_date then return jsonb_build_object('e', 'Date of birth is in the future'); end if;
      return jsonb_build_object('v', d::text);
    when 'ndis_number' then
      v := regexp_replace(v, '\s', '', 'g');
      if v !~ '^[0-9]{9}$' then return jsonb_build_object('e', 'NDIS numbers are 9 digits'); end if;
      return jsonb_build_object('v', v);
    when 'employment_type' then
      v := case regexp_replace(l, '[\s_-]', '', 'g')
        when 'fulltime' then 'full_time' when 'ft' then 'full_time'
        when 'parttime' then 'part_time' when 'pt' then 'part_time'
        when 'casual' then 'casual' when 'contractor' then 'contractor' when 'contract' then 'contractor'
        else null end;
      if v is null then return jsonb_build_object('e', 'Use Full time, Part time, Casual or Contractor'); end if;
      return jsonb_build_object('v', v);
    when 'check_status' then
      v := case regexp_replace(l, '[\s_/-]', '', 'g')
        when 'notstarted' then 'not_started' when 'pending' then 'pending' when 'cleared' then 'cleared'
        when 'expired' then 'expired' when 'barred' then 'barred' when 'notapplicable' then 'not_applicable'
        when 'na' then 'not_applicable' else null end;
      if v is null then return jsonb_build_object('e', 'Use Not started, Pending, Cleared, Expired, Barred or Not applicable'); end if;
      return jsonb_build_object('v', v);
    when 'employee_status' then
      v := case regexp_replace(l, '[\s_-]', '', 'g')
        when 'active' then 'active' when 'onleave' then 'on_leave' when 'inactive' then 'inactive' else null end;
      if v is null then return jsonb_build_object('e', 'Use Active, On leave or Inactive'); end if;
      return jsonb_build_object('v', v);
    when 'participant_status' then
      v := case regexp_replace(l, '[\s_-]', '', 'g')
        when 'active' then 'active' when 'inactive' then 'inactive' when 'discharged' then 'discharged' else null end;
      if v is null then return jsonb_build_object('e', 'Use Active, Inactive or Discharged'); end if;
      return jsonb_build_object('v', v);
    else
      return jsonb_build_object('e', 'Unknown field');
  end case;
end $$;

-- The batch, locked, if the caller may work on it. Importing needs
-- data.import and the manage permission for what is imported, across the
-- whole organisation (not a location-limited grant).
create or replace function private.migration_batch(p_batch uuid, p_statuses public.migration_batch_status[] default null)
returns public.migration_batches language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches;
begin
  select * into b from public.migration_batches where id = p_batch for update;
  if not found
     or not private.has_permission_unscoped(b.organisation_id, 'data.import')
     or not private.has_permission_unscoped(b.organisation_id,
              case b.entity when 'employees' then 'employees.manage' else 'participants.manage' end) then
    raise exception 'Import not found' using errcode = 'P0002';
  end if;
  if p_statuses is not null and not (b.status = any (p_statuses)) then
    raise exception 'This import is %, so that step is not available', replace(b.status::text, '_', ' ') using errcode = 'P0001';
  end if;
  return b;
end $$;

create or replace function private.migration_can_start(p_org uuid, p_entity public.migration_entity)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission_unscoped(p_org, 'data.import')
     and private.has_permission_unscoped(p_org, case p_entity when 'employees' then 'employees.manage' else 'participants.manage' end);
$$;

-- ---------------------------------------------------------------------------
-- Upload
-- ---------------------------------------------------------------------------
create or replace function public.migration_create_batch(
  p_org uuid, p_entity public.migration_entity, p_file_name text, p_kind text, p_sheet text, p_header jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p_file_name, ''), '^.*[\\/]', '')), 200);
begin
  if not private.migration_can_start(p_org, p_entity) then
    raise exception 'You don''t have permission to import %', p_entity using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'The file needs a name' using errcode = '22023'; end if;
  if p_kind not in ('csv', 'xlsx') then raise exception 'Upload a CSV or Excel (.xlsx) file' using errcode = '22023'; end if;
  if p_header is null or jsonb_typeof(p_header) <> 'array' or jsonb_array_length(p_header) = 0 then
    raise exception 'The file has no column headings' using errcode = '22023';
  end if;
  if jsonb_array_length(p_header) > 200 then raise exception 'The file has more than 200 columns' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_header) h
             where jsonb_typeof(h) <> 'string' or char_length(h #>> '{}') > 200) then
    raise exception 'Column headings must be text of 200 characters or fewer' using errcode = '22023';
  end if;
  if (select count(*) from public.migration_batches
      where organisation_id = p_org and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many imports started in the last hour. Try again later' using errcode = '54000';
  end if;
  insert into public.migration_batches (organisation_id, entity, source_file_name, source_kind, source_sheet, header, created_by)
  values (p_org, p_entity, v_name, p_kind, nullif(left(btrim(coalesce(p_sheet, '')), 100), ''), p_header, (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Rows arrive in order, in chunks of up to 1,000, as arrays of text cells.
create or replace function public.migration_add_rows(p_batch uuid, p_first_row integer, p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['uploading']::public.migration_batch_status[]);
  v_width integer := jsonb_array_length(b.header);
  v_n integer;
  v_next integer;
begin
  if b.created_by is distinct from (select auth.uid()) then
    raise exception 'Only the person who started this import can upload its rows' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Invalid rows' using errcode = '22023'; end if;
  v_n := jsonb_array_length(p_rows);
  if v_n = 0 then return 0; end if;
  if v_n > 1000 then raise exception 'Send at most 1,000 rows at a time' using errcode = '22023'; end if;
  select coalesce(max(row_number), 0) + 1 into v_next from public.migration_rows where batch_id = b.id;
  if p_first_row = v_next - v_n and exists (select 1 from public.migration_rows where batch_id = b.id and row_number = p_first_row) then
    return v_n;   -- the same chunk again after a lost response
  end if;
  if p_first_row <> v_next then
    raise exception 'Rows arrived out of order (expected row %)', v_next using errcode = '22023';
  end if;
  if v_next - 1 + v_n > 5000 then raise exception 'An import can have at most 5,000 rows. Split the file' using errcode = '22023'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) r
    where jsonb_typeof(r) <> 'array' or jsonb_array_length(r) > v_width
       or exists (select 1 from jsonb_array_elements(r) c
                  where jsonb_typeof(c) not in ('string', 'null') or char_length(coalesce(c #>> '{}', '')) > 1000)) then
    raise exception 'Each row must be at most % text cells of 1,000 characters or fewer', v_width using errcode = '22023';
  end if;
  insert into public.migration_rows (organisation_id, batch_id, row_number, raw)
  select b.organisation_id, b.id, p_first_row + (o - 1)::int, r
  from jsonb_array_elements(p_rows) with ordinality as t(r, o);
  return v_n;
end $$;

create or replace function public.migration_finish_upload(p_batch uuid, p_total integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['uploading']::public.migration_batch_status[]);
  v_n integer;
begin
  select count(*) into v_n from public.migration_rows where batch_id = b.id;
  if v_n = 0 then raise exception 'The file has no rows below its headings' using errcode = '22023'; end if;
  if v_n <> p_total then
    raise exception 'Only % of % rows arrived. Upload the file again', v_n, p_total using errcode = 'P0001';
  end if;
  update public.migration_batches set status = 'mapping', row_count = v_n where id = b.id;
end $$;

-- ---------------------------------------------------------------------------
-- Mapping and validation
-- ---------------------------------------------------------------------------
-- p_mapping: {"field": {"column": 0, "method": "synonym", "confidence": 0.9, "confirmed": true}, ...}
-- p_options: {"unmapped_acknowledged": true, "match_names": true}
create or replace function public.migration_set_mapping(p_batch uuid, p_mapping jsonb, p_options jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['mapping', 'ready']::public.migration_batch_status[]);
  v_width integer := jsonb_array_length(b.header);
  k text;
  e jsonb;
  v_missing text;
  v_options jsonb;
begin
  if p_mapping is null or jsonb_typeof(p_mapping) <> 'object' then raise exception 'Invalid mapping' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_mapping) loop
    if k not in (select field from private.migration_fields(b.entity)) then
      raise exception 'Unknown field %', k using errcode = '22023';
    end if;
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'column') <> 'number'
       or (e ->> 'column')::numeric <> floor((e ->> 'column')::numeric)
       or (e ->> 'column')::int < 0 or (e ->> 'column')::int >= v_width
       or coalesce(e ->> 'method', '') not in ('exact', 'normalised', 'synonym', 'similar', 'content', 'template', 'manual')
       or jsonb_typeof(e -> 'confidence') <> 'number'
       or (e ->> 'confidence')::numeric not between 0 and 1 then
      raise exception 'Invalid mapping for %', k using errcode = '22023';
    end if;
    if (e ->> 'confidence')::numeric < 0.9 and coalesce((e ->> 'confirmed')::boolean, false) is not true then
      raise exception 'Confirm the suggested column for % before continuing', k using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct (value ->> 'column')) from jsonb_each(p_mapping)) <> (select count(*) from jsonb_object_keys(p_mapping)) then
    raise exception 'A column can only fill one field' using errcode = '22023';
  end if;
  select string_agg(f.field, ', ') into v_missing
  from private.migration_fields(b.entity) f where f.required and not p_mapping ? f.field;
  if v_missing is not null then raise exception 'Choose a column for: %', v_missing using errcode = '22023'; end if;
  if (select count(*) from jsonb_object_keys(p_mapping)) < v_width
     and coalesce((p_options ->> 'unmapped_acknowledged')::boolean, false) is not true then
    raise exception 'Some columns are not mapped. Confirm that they should not be imported' using errcode = '22023';
  end if;
  v_options := jsonb_build_object(
    'unmapped_acknowledged', coalesce((p_options ->> 'unmapped_acknowledged')::boolean, false),
    'match_names', coalesce((p_options ->> 'match_names')::boolean, true));

  update public.migration_batches
     set mapping = p_mapping, options = v_options, status = 'validating', validated_at = null,
         valid_count = 0, invalid_count = 0, duplicate_count = 0
   where id = b.id;
  update public.migration_rows
     set status = 'pending', mapped = null, errors = '[]', warnings = '[]', duplicate_kind = null,
         duplicate_reason = null, duplicate_record_id = null, duplicate_row = null, decision = 'import'
   where batch_id = b.id;
end $$;

-- Clean and check up to p_limit rows from p_from. Returns the next row to
-- check, or null when every row has been checked.
create or replace function public.migration_validate_chunk(p_batch uuid, p_from integer, p_limit integer default 1000)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['validating']::public.migration_batch_status[]);
  r record;
  f record;
  c jsonb;
  v_mapped jsonb;
  v_errors jsonb;
  v_warnings jsonb;
  v_last integer;
begin
  for r in select row_number, raw from public.migration_rows
           where batch_id = b.id and row_number >= p_from order by row_number limit least(greatest(p_limit, 1), 2000) loop
    v_mapped := '{}'::jsonb; v_errors := '[]'::jsonb; v_warnings := '[]'::jsonb;
    for f in select mf.field, mf.kind, mf.required, mf.max_len, (b.mapping -> mf.field ->> 'column')::int as col
             from private.migration_fields(b.entity) mf loop
      if f.col is null then continue; end if;
      c := private.migration_clean(f.kind, r.raw ->> f.col, f.max_len);
      if c ? 'e' then
        v_errors := v_errors || jsonb_build_object('field', f.field, 'message', c ->> 'e');
      else
        v_mapped := v_mapped || jsonb_build_object(f.field, c -> 'v');
        if c ? 'w' then v_warnings := v_warnings || jsonb_build_object('field', f.field, 'message', c ->> 'w'); end if;
        if f.required and c -> 'v' = 'null'::jsonb then
          v_errors := v_errors || jsonb_build_object('field', f.field, 'message', 'Required');
        end if;
      end if;
    end loop;
    if b.entity = 'employees' then
      if v_mapped ->> 'ndis_screening_number' is not null and v_mapped ->> 'ndis_screening_status' is null then
        v_warnings := v_warnings || jsonb_build_object('field', 'ndis_screening_status',
          'message', 'Screening number imported without a status: it will show as Not started until someone checks it');
      end if;
      if v_mapped ->> 'wwcc_number' is not null and v_mapped ->> 'wwcc_status' is null then
        v_warnings := v_warnings || jsonb_build_object('field', 'wwcc_status',
          'message', 'WWCC number imported without a status: it will show as Not applicable until someone checks it');
      end if;
    end if;
    update public.migration_rows
       set mapped = v_mapped, errors = v_errors, warnings = v_warnings,
           status = case when jsonb_array_length(v_errors) > 0 then 'invalid' else 'valid' end::public.migration_row_status
     where batch_id = b.id and row_number = r.row_number;
    v_last := r.row_number;
  end loop;
  if v_last is null or not exists (select 1 from public.migration_rows where batch_id = b.id and row_number > v_last) then
    return null;
  end if;
  return v_last + 1;
end $$;

-- Compare the checked rows with each other and with existing records.
-- Duplicates are flagged and skipped by default; nothing is ever merged.
--   hard: the same ID or NDIS number (can't be imported)
--   soft: the same email, phone, or name (and date of birth): a person
--         decides whether it is someone new
create or replace function private.migration_mark_duplicates(b public.migration_batches)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_names boolean := coalesce((b.options ->> 'match_names')::boolean, true);
begin
  update public.migration_rows set status = 'valid', duplicate_kind = null, duplicate_reason = null,
         duplicate_record_id = null, duplicate_row = null, decision = 'import'
   where batch_id = b.id and status = 'duplicate';

  -- Same ID within the file, then against existing records.
  update public.migration_rows r set status = 'duplicate', duplicate_kind = 'hard', decision = 'skip',
         duplicate_reason = 'Same ID as row ' || d.first_row, duplicate_row = d.first_row
  from (select row_number, min(row_number) over (partition by lower(mapped ->> 'source_reference')) first_row
        from public.migration_rows where batch_id = b.id and status = 'valid' and mapped ->> 'source_reference' is not null) d
  where r.batch_id = b.id and r.row_number = d.row_number and d.first_row < d.row_number;

  if b.entity = 'employees' then
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'hard', decision = 'skip',
           duplicate_reason = 'Same ID as an existing employee', duplicate_record_id = e.id
    from public.employees e
    where r.batch_id = b.id and r.status = 'valid' and e.organisation_id = b.organisation_id
      and lower(e.source_reference) = lower(r.mapped ->> 'source_reference');
  else
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'hard', decision = 'skip',
           duplicate_reason = 'Same ID as an existing participant', duplicate_record_id = p.id
    from public.participants p
    where r.batch_id = b.id and r.status = 'valid' and p.organisation_id = b.organisation_id
      and lower(p.source_reference) = lower(r.mapped ->> 'source_reference');
    -- NDIS numbers are unique per organisation.
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'hard', decision = 'skip',
           duplicate_reason = 'Same NDIS number as row ' || d.first_row, duplicate_row = d.first_row
    from (select row_number, min(row_number) over (partition by mapped ->> 'ndis_number') first_row
          from public.migration_rows where batch_id = b.id and status = 'valid' and mapped ->> 'ndis_number' is not null) d
    where r.batch_id = b.id and r.row_number = d.row_number and d.first_row < d.row_number;
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'hard', decision = 'skip',
           duplicate_reason = 'Same NDIS number as an existing participant', duplicate_record_id = p.id
    from public.participants p
    where r.batch_id = b.id and r.status = 'valid' and p.organisation_id = b.organisation_id
      and p.ndis_number = r.mapped ->> 'ndis_number';
  end if;

  -- Soft matches: possibly the same person.
  update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
         duplicate_reason = 'Same email as row ' || d.first_row, duplicate_row = d.first_row
  from (select row_number, min(row_number) over (partition by mapped ->> 'email') first_row
        from public.migration_rows where batch_id = b.id and status = 'valid' and mapped ->> 'email' is not null) d
  where r.batch_id = b.id and r.row_number = d.row_number and d.first_row < d.row_number;

  if b.entity = 'employees' then
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
           duplicate_reason = 'Same email as an existing employee', duplicate_record_id = x.id
    from (select distinct on (lower(email)) id, lower(email) email from public.employees
          where organisation_id = b.organisation_id and email is not null order by lower(email), created_at) x
    where r.batch_id = b.id and r.status = 'valid' and x.email = r.mapped ->> 'email';
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
           duplicate_reason = 'Same phone number as an existing employee', duplicate_record_id = x.id
    from (select distinct on (private.phone_key(phone)) id, private.phone_key(phone) k from public.employees
          where organisation_id = b.organisation_id and phone is not null order by private.phone_key(phone), created_at) x
    where r.batch_id = b.id and r.status = 'valid' and x.k = private.phone_key(r.mapped ->> 'phone');
    if v_names then
      update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
             duplicate_reason = 'Same name as an existing employee', duplicate_record_id = x.id
      from (select distinct on (private.name_key(first_name, last_name)) id, private.name_key(first_name, last_name) k
            from public.employees where organisation_id = b.organisation_id
            order by private.name_key(first_name, last_name), created_at) x
      where r.batch_id = b.id and r.status = 'valid' and x.k = private.name_key(r.mapped ->> 'first_name', r.mapped ->> 'last_name');
      update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
             duplicate_reason = 'Same name as row ' || d.first_row, duplicate_row = d.first_row
      from (select row_number, min(row_number) over (partition by private.name_key(mapped ->> 'first_name', mapped ->> 'last_name')) first_row
            from public.migration_rows where batch_id = b.id and status = 'valid') d
      where r.batch_id = b.id and r.row_number = d.row_number and d.first_row < d.row_number;
    end if;
  else
    update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
           duplicate_reason = 'Same email as an existing participant', duplicate_record_id = x.id
    from (select distinct on (lower(email)) id, lower(email) email from public.participants
          where organisation_id = b.organisation_id and email is not null order by lower(email), created_at) x
    where r.batch_id = b.id and r.status = 'valid' and x.email = r.mapped ->> 'email';
    if v_names then
      update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
             duplicate_reason = 'Same name and date of birth as an existing participant', duplicate_record_id = x.id
      from (select distinct on (private.name_key(first_name, last_name), date_of_birth) id,
                   private.name_key(first_name, last_name) k, date_of_birth
            from public.participants where organisation_id = b.organisation_id
            order by private.name_key(first_name, last_name), date_of_birth, created_at) x
      where r.batch_id = b.id and r.status = 'valid'
        and x.k = private.name_key(r.mapped ->> 'first_name', r.mapped ->> 'last_name')
        and x.date_of_birth = (r.mapped ->> 'date_of_birth')::date;
      update public.migration_rows r set status = 'duplicate', duplicate_kind = 'soft', decision = 'skip',
             duplicate_reason = 'Same name and date of birth as row ' || d.first_row, duplicate_row = d.first_row
      from (select row_number, min(row_number) over (
              partition by private.name_key(mapped ->> 'first_name', mapped ->> 'last_name'), mapped ->> 'date_of_birth') first_row
            from public.migration_rows where batch_id = b.id and status = 'valid') d
      where r.batch_id = b.id and r.row_number = d.row_number and d.first_row < d.row_number;
    end if;
  end if;
end $$;

create or replace function private.name_key(p_first text, p_last text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(coalesce(p_first, '') || ' ' || coalesce(p_last, ''), '[^[:alpha:]]+', '', 'g'));
$$;

create or replace function private.phone_key(p text)
returns text language sql immutable set search_path = '' as $$
  select case when d ~ '^61[0-9]{9}$' then '0' || substring(d from 3) else d end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') d) x;
$$;

create or replace function private.migration_count(p_batch uuid)
returns void language sql security definer set search_path = '' as $$
  update public.migration_batches b set
    valid_count       = (select count(*) from public.migration_rows where batch_id = b.id and status = 'valid'),
    invalid_count     = (select count(*) from public.migration_rows where batch_id = b.id and status = 'invalid'),
    duplicate_count   = (select count(*) from public.migration_rows where batch_id = b.id and (status = 'duplicate' or duplicate_kind is not null)),
    imported_count    = (select count(*) from public.migration_rows where batch_id = b.id and status in ('imported', 'rolled_back', 'kept')),
    skipped_count     = (select count(*) from public.migration_rows where batch_id = b.id and status = 'skipped'),
    failed_count      = (select count(*) from public.migration_rows where batch_id = b.id and status = 'failed'),
    rolled_back_count = (select count(*) from public.migration_rows where batch_id = b.id and status = 'rolled_back'),
    kept_count        = (select count(*) from public.migration_rows where batch_id = b.id and status = 'kept')
  where b.id = p_batch;
$$;

create or replace function public.migration_finish_validation(p_batch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch, array['validating']::public.migration_batch_status[]);
begin
  if exists (select 1 from public.migration_rows where batch_id = b.id and status = 'pending') then
    raise exception 'Some rows haven''t been checked yet' using errcode = 'P0001';
  end if;
  perform private.migration_mark_duplicates(b);
  update public.migration_batches set status = 'ready', validated_at = now() where id = b.id;
  perform private.migration_count(b.id);
end $$;

-- Possible duplicates (soft) can be imported as new people if a person decides so.
create or replace function public.migration_set_decision(p_batch uuid, p_row integer, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['ready']::public.migration_batch_status[]);
  r public.migration_rows;
begin
  select * into r from public.migration_rows where batch_id = b.id and row_number = p_row for update;
  if not found or r.status <> 'duplicate' then raise exception 'Row not found' using errcode = 'P0002'; end if;
  if p_decision not in ('import', 'skip') then raise exception 'Invalid decision' using errcode = '22023'; end if;
  if r.duplicate_kind = 'hard' and p_decision = 'import' then
    raise exception 'This row has the same ID or NDIS number as another record and can''t be imported' using errcode = '22023';
  end if;
  update public.migration_rows set decision = p_decision where batch_id = b.id and row_number = p_row;
end $$;

-- ---------------------------------------------------------------------------
-- Approve, import, reconcile
-- ---------------------------------------------------------------------------
create or replace function public.migration_approve(p_batch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch, array['ready']::public.migration_batch_status[]);
begin
  if not exists (select 1 from public.migration_rows where batch_id = b.id
                 and (status = 'valid' or (status = 'duplicate' and decision = 'import'))) then
    raise exception 'There are no rows to import' using errcode = 'P0001';
  end if;
  update public.migration_batches set status = 'importing', approved_by = (select auth.uid()), approved_at = now() where id = b.id;
end $$;

-- Import up to p_limit rows. Each row is its own savepoint: one bad row
-- fails on its own and the rest carry on.
create or replace function public.migration_import_chunk(p_batch uuid, p_limit integer default 250)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['importing']::public.migration_batch_status[]);
  r public.migration_rows;
  m jsonb;
  v_id uuid;
  v_updated timestamptz;
  v_dup uuid;
  v_done integer := 0;
  v_imported integer;
begin
  perform set_config('app.audit_reason', 'Imported from ' || b.source_file_name || ' (Migration Centre)', true);
  for r in select * from public.migration_rows
           where batch_id = b.id and (status = 'valid' or (status = 'duplicate' and decision = 'import'))
           order by row_number limit least(greatest(p_limit, 1), 500) loop
    m := r.mapped;
    v_dup := null;
    -- Checked again now: records may have been added since validation.
    if m ->> 'source_reference' is not null then
      if b.entity = 'employees' then
        select id into v_dup from public.employees where organisation_id = b.organisation_id and lower(source_reference) = lower(m ->> 'source_reference');
      else
        select id into v_dup from public.participants where organisation_id = b.organisation_id and lower(source_reference) = lower(m ->> 'source_reference');
      end if;
    end if;
    if v_dup is null and b.entity = 'participants' and m ->> 'ndis_number' is not null then
      select id into v_dup from public.participants where organisation_id = b.organisation_id and ndis_number = m ->> 'ndis_number';
    end if;
    if v_dup is not null then
      update public.migration_rows set status = 'skipped', duplicate_kind = 'hard', duplicate_record_id = v_dup,
             duplicate_reason = 'A matching record was added after the check', decision = 'skip'
       where batch_id = b.id and row_number = r.row_number;
      v_done := v_done + 1;
      continue;
    end if;
    begin
      if b.entity = 'employees' then
        insert into public.employees (organisation_id, first_name, last_name, email, phone, address_line1, address_line2,
          suburb, state, postcode, employment_type, position, commencement_date, ndis_screening_status,
          ndis_screening_number, ndis_screening_expiry, wwcc_status, wwcc_number, wwcc_expiry, status, deactivated_at,
          created_by, source_batch_id, source_reference)
        values (b.organisation_id, m ->> 'first_name', m ->> 'last_name', m ->> 'email', m ->> 'phone',
          m ->> 'address_line1', m ->> 'address_line2', m ->> 'suburb', m ->> 'state', m ->> 'postcode',
          coalesce(m ->> 'employment_type', 'casual')::public.employment_type, m ->> 'position',
          (m ->> 'commencement_date')::date,
          coalesce(m ->> 'ndis_screening_status', 'not_started')::public.check_status,
          m ->> 'ndis_screening_number', (m ->> 'ndis_screening_expiry')::date,
          coalesce(m ->> 'wwcc_status', 'not_applicable')::public.check_status,
          m ->> 'wwcc_number', (m ->> 'wwcc_expiry')::date,
          coalesce(m ->> 'status', 'active')::public.employee_status,
          case when m ->> 'status' = 'inactive' then now() end,
          (select auth.uid()), b.id, m ->> 'source_reference')
        returning id, updated_at into v_id, v_updated;
      else
        insert into public.participants (organisation_id, first_name, last_name, preferred_name, date_of_birth,
          ndis_number, email, phone, address_line1, address_line2, suburb, state, postcode,
          service_commencement_date, status, created_by, source_batch_id, source_reference)
        values (b.organisation_id, m ->> 'first_name', m ->> 'last_name', m ->> 'preferred_name',
          (m ->> 'date_of_birth')::date, m ->> 'ndis_number', m ->> 'email', m ->> 'phone',
          m ->> 'address_line1', m ->> 'address_line2', m ->> 'suburb', m ->> 'state', m ->> 'postcode',
          (m ->> 'service_commencement_date')::date, coalesce(m ->> 'status', 'active')::public.participant_status,
          (select auth.uid()), b.id, m ->> 'source_reference')
        returning id, updated_at into v_id, v_updated;
      end if;
      update public.migration_rows set status = 'imported', created_record_id = v_id, created_record_updated_at = v_updated
       where batch_id = b.id and row_number = r.row_number;
    exception when others then
      update public.migration_rows set status = 'failed',
             note = case when sqlstate = '23505' then 'A matching record already exists' else 'The database refused this row: ' || left(sqlerrm, 200) end
       where batch_id = b.id and row_number = r.row_number;
    end;
    v_done := v_done + 1;
  end loop;

  if v_done = 0 then
    -- Finished: duplicates left to skip are marked skipped; reconcile by count.
    update public.migration_rows set status = 'skipped' where batch_id = b.id and status = 'duplicate';
    perform private.migration_count(b.id);
    select imported_count into v_imported from public.migration_batches where id = b.id;
    update public.migration_batches set status = 'imported', imported_at = now(), retain_until = now() + interval '30 days',
      reconciliation = jsonb_build_object(
        'rows_in_file', row_count,
        'imported', v_imported,
        'records_found', case b.entity
          when 'employees' then (select count(*) from public.employees where source_batch_id = b.id)
          else (select count(*) from public.participants where source_batch_id = b.id) end,
        'skipped', skipped_count, 'invalid', invalid_count, 'failed', failed_count,
        'checked_at', now())
     where id = b.id;
    return jsonb_build_object('done', true);
  end if;
  perform private.migration_count(b.id);
  return jsonb_build_object('done', false, 'processed', v_done,
    'remaining', (select count(*) from public.migration_rows where batch_id = b.id
                  and (status = 'valid' or (status = 'duplicate' and decision = 'import'))));
end $$;

-- ---------------------------------------------------------------------------
-- Rollback
-- ---------------------------------------------------------------------------
-- Tables that hold rows pointing at this record (found from the foreign keys,
-- so tables added later are covered too).
create or replace function private.record_in_use(p_table regclass, p_id uuid)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare
  c record;
  v_found boolean;
  v_tables text[] := '{}';
begin
  for c in
    select con.conrelid::regclass as tbl, a.attname as col
    from pg_constraint con
    join lateral unnest(con.confkey) with ordinality as fk(attnum, pos) on true
    join pg_attribute ra on ra.attrelid = con.confrelid and ra.attnum = fk.attnum and ra.attname = 'id'
    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[fk.pos]
    where con.contype = 'f' and con.confrelid = p_table and con.conrelid <> p_table
  loop
    execute format('select exists (select 1 from %s where %I = $1)', c.tbl, c.col) into v_found using p_id;
    if v_found then v_tables := v_tables || replace(c.tbl::text, 'public.', ''); end if;
  end loop;
  return v_tables;
end $$;

create or replace function public.migration_rollback_chunk(p_batch uuid, p_reason text, p_limit integer default 200)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['imported', 'rolling_back']::public.migration_batch_status[]);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.migration_rows;
  v_updated timestamptz;
  v_user uuid;
  v_found boolean;
  v_used text[];
  v_done integer := 0;
begin
  if b.status = 'imported' then
    if char_length(coalesce(v_reason, '')) < 10 then
      raise exception 'Give a reason for the rollback (at least 10 characters)' using errcode = '22023';
    end if;
    update public.migration_batches set status = 'rolling_back', rollback_reason = v_reason,
           rolled_back_by = (select auth.uid()) where id = b.id;
  end if;
  perform set_config('app.audit_reason', 'Rollback of ' || b.source_file_name || ': ' || coalesce(v_reason, b.rollback_reason), true);

  for r in select * from public.migration_rows where batch_id = b.id and status = 'imported'
           order by row_number limit least(greatest(p_limit, 1), 500) loop
    v_used := '{}';
    if b.entity = 'employees' then
      select true, updated_at, user_id into v_found, v_updated, v_user from public.employees
       where id = r.created_record_id and organisation_id = b.organisation_id and source_batch_id = b.id for update;
    else
      select true, updated_at, null into v_found, v_updated, v_user from public.participants
       where id = r.created_record_id and organisation_id = b.organisation_id and source_batch_id = b.id for update;
    end if;
    if not coalesce(v_found, false) then
      update public.migration_rows set status = 'rolled_back', note = 'Already removed' where batch_id = b.id and row_number = r.row_number;
    elsif v_updated is distinct from r.created_record_updated_at then
      update public.migration_rows set status = 'kept', note = 'Changed after the import, so it was kept'
       where batch_id = b.id and row_number = r.row_number;
    elsif v_user is not null then
      update public.migration_rows set status = 'kept', note = 'Linked to a user account, so it was kept'
       where batch_id = b.id and row_number = r.row_number;
    else
      v_used := private.record_in_use(
        case b.entity when 'employees' then 'public.employees'::regclass else 'public.participants'::regclass end,
        r.created_record_id);
      if cardinality(v_used) > 0 then
        update public.migration_rows set status = 'kept', note = 'In use (' || array_to_string(v_used, ', ') || '), so it was kept'
         where batch_id = b.id and row_number = r.row_number;
      else
        if b.entity = 'employees' then
          delete from public.employees where id = r.created_record_id;
        else
          delete from public.participants where id = r.created_record_id;
        end if;
        update public.migration_rows set status = 'rolled_back' where batch_id = b.id and row_number = r.row_number;
      end if;
    end if;
    v_found := null;
    v_done := v_done + 1;
  end loop;

  perform private.migration_count(b.id);
  if v_done = 0 then
    update public.migration_batches set status = 'rolled_back', rolled_back_at = now(),
           retain_until = now() + interval '30 days' where id = b.id;
    return jsonb_build_object('done', true);
  end if;
  return jsonb_build_object('done', false, 'processed', v_done,
    'remaining', (select count(*) from public.migration_rows where batch_id = b.id and status = 'imported'));
end $$;

create or replace function public.migration_cancel(p_batch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch,
  array['uploading', 'mapping', 'validating', 'ready']::public.migration_batch_status[]);
begin
  update public.migration_batches set status = 'cancelled', retain_until = now(), purged_at = now() where id = b.id;
  update public.migration_rows set raw = null, mapped = null where batch_id = b.id;
end $$;

-- ---------------------------------------------------------------------------
-- Templates
-- ---------------------------------------------------------------------------
create or replace function public.migration_save_template(p_org uuid, p_entity public.migration_entity, p_name text, p_mapping jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  k text;
  e jsonb;
begin
  if not private.migration_can_start(p_org, p_entity) then
    raise exception 'You don''t have permission to import %', p_entity using errcode = '42501';
  end if;
  if p_mapping is null or jsonb_typeof(p_mapping) <> 'object' or p_mapping = '{}'::jsonb then
    raise exception 'The template has no columns' using errcode = '22023';
  end if;
  for k, e in select * from jsonb_each(p_mapping) loop
    if k not in (select field from private.migration_fields(p_entity))
       or jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 200 then
      raise exception 'Invalid template column for %', k using errcode = '22023';
    end if;
  end loop;
  insert into public.migration_templates (organisation_id, entity, name, mapping, created_by)
  values (p_org, p_entity, btrim(p_name), p_mapping, (select auth.uid()))
  on conflict (organisation_id, entity, lower(btrim(name)))
  do update set mapping = excluded.mapping
  returning id into v_id;
  return v_id;
exception when check_violation then
  raise exception 'Template names are 2 to 80 characters' using errcode = '22023';
end $$;

create or replace function public.migration_delete_template(p_template uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.migration_templates;
begin
  select * into t from public.migration_templates where id = p_template;
  if not found or not private.migration_can_start(t.organisation_id, t.entity) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  delete from public.migration_templates where id = t.id;
end $$;

-- ---------------------------------------------------------------------------
-- Retention: staged cell values are removed 30 days after a batch finishes.
-- Counts, statuses, notes and the IDs of created records stay.
-- ---------------------------------------------------------------------------
create or replace function private.migration_purge()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  with done as (
    update public.migration_batches set purged_at = now()
     where purged_at is null and retain_until is not null and retain_until < now()
       and status in ('imported', 'rolled_back', 'cancelled')
    returning id)
  update public.migration_rows r set raw = null, mapped = null from done where r.batch_id = done.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('careroster-migration-purge', '40 16 * * *', 'select private.migration_purge()');
  end if;
end $outer$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.migration_create_batch(uuid, public.migration_entity, text, text, text, jsonb)',
    'public.migration_add_rows(uuid, integer, jsonb)', 'public.migration_finish_upload(uuid, integer)',
    'public.migration_set_mapping(uuid, jsonb, jsonb)', 'public.migration_validate_chunk(uuid, integer, integer)',
    'public.migration_finish_validation(uuid)', 'public.migration_set_decision(uuid, integer, text)',
    'public.migration_approve(uuid)', 'public.migration_import_chunk(uuid, integer)',
    'public.migration_rollback_chunk(uuid, text, integer)', 'public.migration_cancel(uuid)',
    'public.migration_save_template(uuid, public.migration_entity, text, jsonb)', 'public.migration_delete_template(uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
revoke all on function private.send_document_reminders() from authenticated;
revoke all on function private.generate_pattern_shifts(public.shift_recurrences, date, date, text) from authenticated;
revoke all on function private.notify_roster_batch(uuid, uuid, public.notification_type, text, text, uuid) from authenticated;
revoke all on function private.bootstrap_platform_superadmin(text) from authenticated, service_role;
revoke all on function private.platform_log(text, uuid, text, text, text, jsonb) from authenticated;
revoke all on function private.platform_role_of(uuid) from authenticated;
revoke all on function private.support_session(uuid, boolean) from authenticated;
revoke all on function private.support_log(private.platform_support_sessions, text, jsonb, text) from authenticated;
revoke all on function private.notify_org_admins(uuid, text, text) from authenticated;
revoke all on function private.migration_batch(uuid, public.migration_batch_status[]) from authenticated;
revoke all on function private.migration_mark_duplicates(public.migration_batches) from authenticated;
revoke all on function private.migration_count(uuid) from authenticated;
revoke all on function private.migration_purge() from authenticated;
revoke all on function private.record_in_use(regclass, uuid) from authenticated;
