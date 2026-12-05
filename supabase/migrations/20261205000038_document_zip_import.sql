-- =============================================================================
-- 1.2.3 — Bulk employee document import from a ZIP archive (Release D)
--
-- The archive never reaches the server as a whole. The browser reads its
-- directory with the defensive reader (limits, zip-bomb and path checks) and
-- sends only the list of files here. The database suggests the employee and
-- category for each file; a person confirms anything uncertain and approves.
-- The browser then uploads each approved file to the employee's private
-- folder with the person's own session (the existing storage policy applies),
-- and migration_import_document records it.
--
-- Imported documents get the status 'imported' ("Imported – verification
-- required"): never approved automatically, kept out of compliance as valid,
-- and verified (approved) or rejected by a reviewer like any submission. No
-- existing document is replaced or superseded by an import.
--
-- Malware scanning: none is available to this deployment. Every file is
-- checked by type (its first bytes, on the server) and size; nothing more is
-- claimed. Reviewers see that an imported file wasn't scanned.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.employee_documents
  add column source_batch_id uuid,
  add column source_path text check (source_path is null or char_length(source_path) between 1 and 400);
alter table public.employee_documents
  add constraint employee_documents_source_batch_fkey foreign key (organisation_id, source_batch_id)
  references public.migration_batches (organisation_id, id);
create index employee_documents_source_batch_idx on public.employee_documents (source_batch_id) where source_batch_id is not null;

alter table public.employee_document_events drop constraint employee_document_events_action_check;
alter table public.employee_document_events add constraint employee_document_events_action_check
  check (action in ('uploaded', 'submitted', 'review_started', 'approved', 'rejected',
                    'replacement_requested', 'superseded', 'details_changed', 'imported'));

alter table public.migration_batches drop constraint migration_batches_source_kind_check;
alter table public.migration_batches add constraint migration_batches_source_kind_check
  check (source_kind in ('csv', 'xlsx', 'zip'));
alter table public.migration_batches
  add column source_fingerprint text check (source_fingerprint is null or char_length(source_fingerprint) <= 200);

-- ---------------------------------------------------------------------------
-- Permission checks now know about document batches
-- ---------------------------------------------------------------------------
create or replace function private.migration_manage_key(p_entity public.migration_entity)
returns text language sql immutable set search_path = '' as $$
  select case p_entity::text
    when 'employees' then 'employees.manage'
    when 'participants' then 'participants.manage'
    else 'documents.upload' end;
$$;

create or replace function private.migration_batch(p_batch uuid, p_statuses public.migration_batch_status[] default null)
returns public.migration_batches language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches;
begin
  select * into b from public.migration_batches where id = p_batch for update;
  if not found
     or not private.has_permission_unscoped(b.organisation_id, 'data.import')
     or not private.has_permission_unscoped(b.organisation_id, private.migration_manage_key(b.entity)) then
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
     and private.has_permission_unscoped(p_org, private.migration_manage_key(p_entity));
$$;

-- Spreadsheet steps refuse document batches (and the reverse below).
create or replace function private.migration_require_rows_entity(b public.migration_batches)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if b.entity::text = 'employee_documents' then
    raise exception 'This step is for spreadsheet imports' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Matching files to employees and categories
-- ---------------------------------------------------------------------------
create or replace function private.text_key(p text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(coalesce(p, ''), '[^[:alnum:]]+', '', 'g'));
$$;

-- Significant words: 3+ letters, without words every category shares.
create or replace function private.doc_words(p text)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct w), '{}')
  from regexp_split_to_table(lower(coalesce(p, '')), '[^[:alnum:]]+') w
  where char_length(w) >= 3
    and w not in ('certificate', 'certification', 'check', 'card', 'document', 'documents', 'the', 'and', 'for',
                  'copy', 'scan', 'scanned', 'pdf', 'jpg', 'jpeg', 'png', 'file', 'final', 'new', 'old');
$$;

-- Lookup tables for one batch's organisation, built once per call.
create or replace function private.doc_match_prepare(p_org uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  drop table if exists pg_temp.mig_emp;
  drop table if exists pg_temp.mig_cat;
  create temp table mig_emp on commit drop as
    select e.id, lower(btrim(e.source_reference)) as ref, lower(btrim(e.email)) as email,
           private.text_key(e.first_name || e.last_name) as nk1, private.text_key(e.last_name || e.first_name) as nk2
    from public.employees e where e.organisation_id = p_org;
  create index on pg_temp.mig_emp (ref);
  create index on pg_temp.mig_emp (email);
  create index on pg_temp.mig_emp (nk1);
  create index on pg_temp.mig_emp (nk2);
  create temp table mig_cat on commit drop as
    select c.id, lower(btrim(c.name)) as name_l, private.text_key(c.name) as nk, private.doc_words(c.name) as words
    from public.document_categories c where c.organisation_id = p_org and c.active;
end $$;

-- {"id", "method", "confidence", "note"} for the employee a file belongs to.
create or replace function private.doc_match_employee(p_candidates text[], p_path text, p_explicit boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c text;
  v_ids uuid[];
  v_key text;
begin
  foreach c in array p_candidates loop
    c := btrim(coalesce(c, ''));
    continue when c = '';
    select array_agg(id) into v_ids from pg_temp.mig_emp where ref = lower(c);
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1], 'method', 'Employee ID', 'confidence', 1); end if;
    select array_agg(id) into v_ids from pg_temp.mig_emp where email = lower(c);
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1], 'method', 'Email', 'confidence', 1); end if;
    v_key := private.text_key(c);
    if char_length(v_key) >= 3 then
      select array_agg(id) into v_ids from pg_temp.mig_emp where nk1 = v_key or nk2 = v_key;
      if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1], 'method', 'Name', 'confidence', 0.9); end if;
      if cardinality(v_ids) > 1 then
        return jsonb_build_object('method', 'Name', 'confidence', 0, 'note', format('More than one employee is called "%s"', c));
      end if;
    end if;
    if p_explicit then
      return jsonb_build_object('confidence', 0, 'note', format('No employee matches "%s"', c));
    end if;
  end loop;
  -- A name somewhere in the folder or file name.
  v_key := private.text_key(p_path);
  select array_agg(id) into v_ids from pg_temp.mig_emp
   where (char_length(nk1) >= 6 and position(nk1 in v_key) > 0) or (char_length(nk2) >= 6 and position(nk2 in v_key) > 0);
  if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1], 'method', 'Name in the path', 'confidence', 0.75); end if;
  if cardinality(v_ids) > 1 then return jsonb_build_object('confidence', 0, 'note', 'The path matches more than one employee'); end if;
  return jsonb_build_object('confidence', 0);
end $$;

create or replace function private.doc_match_category(p_candidates text[], p_path text, p_explicit boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c text;
  v_ids uuid[];
  v_words text[] := private.doc_words(p_path);
  r record;
  v_best record;
  v_tie boolean := false;
begin
  foreach c in array p_candidates loop
    c := lower(btrim(coalesce(c, '')));
    continue when c = '';
    select array_agg(id) into v_ids from pg_temp.mig_cat where name_l = c or nk = private.text_key(c);
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1], 'method', 'Category name', 'confidence', 1); end if;
    if p_explicit then
      return jsonb_build_object('confidence', 0, 'note', format('No active category is called "%s"', c));
    end if;
  end loop;
  -- Words of the category name found in the path (most words wins; a tie is left to a person).
  for r in
    select id, cardinality(words) as total,
           (select count(*) from unnest(words) w where w = any (v_words)) as hit
    from pg_temp.mig_cat where cardinality(words) > 0
    order by 3 desc, (select count(*) from unnest(words) w where w = any (v_words))::numeric / cardinality(words) desc
  loop
    if r.hit = 0 then exit; end if;
    if v_best is null then v_best := r;
    elsif r.hit = v_best.hit and r.hit::numeric / r.total = v_best.hit::numeric / v_best.total then v_tie := true; exit;
    else exit;
    end if;
  end loop;
  if v_best is null or v_best.hit::numeric / v_best.total < 0.5 then return jsonb_build_object('confidence', 0); end if;
  if v_tie then return jsonb_build_object('confidence', 0, 'note', 'The path matches more than one category'); end if;
  return jsonb_build_object('id', v_best.id, 'method', 'Words in the path',
    'confidence', round(0.5 + 0.4 * v_best.hit::numeric / v_best.total, 2));
end $$;

-- Recheck one row from its mapped values: errors, warnings, duplicates, status.
create or replace function private.doc_evaluate(b public.migration_batches, p_row integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.migration_rows;
  m jsonb;
  e public.employees;
  c public.document_categories;
  v_errors jsonb := '[]';
  v_warnings jsonb := '[]';
  v_dup uuid;
  v_status public.migration_row_status;
begin
  select * into r from public.migration_rows where batch_id = b.id and row_number = p_row;
  if r.status in ('skipped', 'imported', 'failed', 'rolled_back', 'kept') then return; end if;
  m := r.mapped;
  if m ->> 'employee_id' is not null then
    select * into e from public.employees where id = (m ->> 'employee_id')::uuid and organisation_id = b.organisation_id;
  end if;
  if m ->> 'category_id' is not null then
    select * into c from public.document_categories where id = (m ->> 'category_id')::uuid and organisation_id = b.organisation_id and active;
  end if;
  if e.id is null then
    v_errors := v_errors || jsonb_build_object('field', 'employee', 'message', coalesce(m ->> 'employee_note', 'Choose the employee'));
  elsif coalesce((m ->> 'employee_confidence')::numeric, 0) < 0.9 and not coalesce((m ->> 'employee_confirmed')::boolean, false) then
    v_errors := v_errors || jsonb_build_object('field', 'employee', 'message', 'Check the suggested employee (' || coalesce(m ->> 'employee_method', 'suggested') || ')');
  end if;
  if c.id is null then
    v_errors := v_errors || jsonb_build_object('field', 'category', 'message', coalesce(m ->> 'category_note', 'Choose the category'));
  elsif coalesce((m ->> 'category_confidence')::numeric, 0) < 0.9 and not coalesce((m ->> 'category_confirmed')::boolean, false) then
    v_errors := v_errors || jsonb_build_object('field', 'category', 'message', 'Check the suggested category (' || coalesce(m ->> 'category_method', 'suggested') || ')');
  end if;
  if e.id is not null and c.id is not null and not private.can_manage_documents(b.organisation_id, 'documents.upload', e.id, c.id) then
    v_errors := v_errors || jsonb_build_object('field', 'employee', 'message', 'You can''t add documents in this category for this employee');
  end if;
  if m ? 'date_error' then
    v_errors := v_errors || jsonb_build_object('field', 'dates', 'message', m ->> 'date_error');
  elsif (m ->> 'expires_on')::date < (m ->> 'issued_on')::date then
    v_errors := v_errors || jsonb_build_object('field', 'dates', 'message', 'Expires before it was issued');
  end if;
  if c.id is not null and c.expiry_rule = 'required' and m ->> 'expires_on' is null then
    v_warnings := v_warnings || jsonb_build_object('field', 'dates', 'message', 'This category needs an expiry date before the document can be verified');
  end if;

  v_status := case when jsonb_array_length(v_errors) > 0 then 'invalid' else 'valid' end;
  if v_status = 'valid' then
    select d.id into v_dup from public.employee_documents d
     where d.employee_id = e.id and d.category_id = c.id and d.file_name = m ->> 'file_name'
       and d.size_bytes = (r.raw ->> 'size')::bigint and d.status <> 'superseded' limit 1;
  end if;
  update public.migration_rows set errors = v_errors, warnings = v_warnings,
    status = case when v_dup is not null then 'duplicate' when r.duplicate_row is not null and v_status = 'valid' then 'duplicate' else v_status end,
    duplicate_kind = case when v_dup is not null or (r.duplicate_row is not null and v_status = 'valid') then 'soft' end,
    duplicate_record_id = v_dup,
    duplicate_reason = case when v_dup is not null then 'The same file is already on this employee''s documents'
                            when r.duplicate_row is not null and v_status = 'valid' then 'Same file as row ' || r.duplicate_row end,
    decision = case when v_dup is not null and r.status <> 'duplicate' then 'skip' else r.decision end
  where batch_id = b.id and row_number = p_row;
end $$;

-- ---------------------------------------------------------------------------
-- Creating a document batch
-- ---------------------------------------------------------------------------
-- p_entries: [{"path", "size", "crc32", "problem", "manifest": {"employee", "category",
--              "issued_on", "expires_on", "reference_number"}}], at most 2,000.
create or replace function public.migration_create_document_batch(p_org uuid, p_file_name text, p_fingerprint text, p_entries jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  b public.migration_batches;
  v_name text := left(btrim(regexp_replace(coalesce(p_file_name, ''), '^.*[\\/]', '')), 200);
  r record;
  x jsonb;
  v_file text;
  v_ext text;
  v_folders text[];
  v_manifest jsonb;
  v_emp jsonb;
  v_cat jsonb;
  v_mapped jsonb;
  v_skip text;
  d1 jsonb;
  d2 jsonb;
begin
  if not private.migration_can_start(p_org, 'employee_documents') then
    raise exception 'You don''t have permission to import documents' using errcode = '42501';
  end if;
  if v_name = '' or lower(v_name) !~ '\.zip$' then raise exception 'Choose a ZIP file' using errcode = '22023'; end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'The archive has no files' using errcode = '22023';
  end if;
  if jsonb_array_length(p_entries) > 2000 then raise exception 'An archive can have at most 2,000 files. Split it' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_entries) e
             where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'path') <> 'string'
                or char_length(e ->> 'path') not between 1 and 400 or jsonb_typeof(e -> 'size') <> 'number'
                or (e ->> 'size')::numeric < 0 or (e ->> 'size')::numeric > 4294967295
                or (e ? 'manifest' and jsonb_typeof(e -> 'manifest') not in ('object', 'null'))) then
    raise exception 'The list of files couldn''t be read' using errcode = '22023';
  end if;
  if (select count(*) from public.migration_batches
      where organisation_id = p_org and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many imports started in the last hour. Try again later' using errcode = '54000';
  end if;

  insert into public.migration_batches (organisation_id, entity, source_file_name, source_kind, header, created_by,
    source_fingerprint, status, row_count)
  values (p_org, 'employee_documents', v_name, 'zip', '["File"]'::jsonb, (select auth.uid()),
    left(p_fingerprint, 200), 'validating', jsonb_array_length(p_entries))
  returning * into b;
  perform private.doc_match_prepare(p_org);

  for r in select e as entry, o::int as n from jsonb_array_elements(p_entries) with ordinality as t(e, o) loop
    x := jsonb_build_object('path', r.entry ->> 'path', 'size', (r.entry ->> 'size')::bigint,
                            'crc32', r.entry -> 'crc32', 'problem', r.entry ->> 'problem');
    v_folders := string_to_array(r.entry ->> 'path', '/');
    v_file := v_folders[cardinality(v_folders)];
    v_folders := v_folders[1:cardinality(v_folders) - 1];
    v_ext := lower(substring(v_file from '\.([A-Za-z0-9]+)$'));
    v_manifest := case when jsonb_typeof(r.entry -> 'manifest') = 'object' then r.entry -> 'manifest' end;
    if v_manifest is not null then x := x || jsonb_build_object('manifest', v_manifest); end if;

    v_skip := case
      when r.entry ->> 'problem' = 'unsafe_path' then 'Unsafe path (absolute or containing "..")'
      when r.entry ->> 'problem' = 'too_deep' then 'Too many folder levels'
      when r.entry ->> 'problem' = 'encrypted' then 'Password-protected in the archive'
      when r.entry ->> 'problem' = 'unsupported_method' then 'Compressed in a way that isn''t supported'
      when r.entry ->> 'problem' = 'suspicious_ratio' then 'Compressed far more than a document can be (possible zip bomb)'
      when r.entry ->> 'problem' is not null then 'Can''t be read'
      when v_file ~ '^\.' or r.entry ->> 'path' ~* '(^|/)__MACOSX/' or lower(v_file) in ('thumbs.db', 'desktop.ini') then 'System file'
      when v_ext not in ('pdf', 'png', 'jpg', 'jpeg') or v_ext is null then 'Not a PDF, PNG or JPG'
      when (r.entry ->> 'size')::bigint = 0 then 'Empty file'
      when (r.entry ->> 'size')::bigint > 10485760 then 'Larger than 10 MB'
    end;
    if v_skip is not null then
      insert into public.migration_rows (organisation_id, batch_id, row_number, raw, mapped, status, decision, note)
      values (p_org, b.id, r.n, x, jsonb_build_object('file_name', left(v_file, 200)), 'skipped', 'skip', v_skip);
      continue;
    end if;

    v_emp := private.doc_match_employee(
      case when v_manifest ->> 'employee' is not null then array[v_manifest ->> 'employee']
           else v_folders || regexp_replace(v_file, '\.[^.]*$', '')
                || regexp_split_to_array(regexp_replace(v_file, '\.[^.]*$', ''), '[\s_.-]+') end,
      r.entry ->> 'path', v_manifest ->> 'employee' is not null);
    v_cat := private.doc_match_category(
      case when v_manifest ->> 'category' is not null then array[v_manifest ->> 'category'] else v_folders || regexp_replace(v_file, '\.[^.]*$', '') end,
      r.entry ->> 'path', v_manifest ->> 'category' is not null);
    d1 := private.migration_clean('date', v_manifest ->> 'issued_on', 10);
    d2 := private.migration_clean('date', v_manifest ->> 'expires_on', 10);
    v_mapped := jsonb_strip_nulls(jsonb_build_object(
      'file_name', left(v_file, 200), 'ext', v_ext,
      'employee_id', v_emp ->> 'id', 'employee_method', v_emp ->> 'method',
      'employee_confidence', (v_emp ->> 'confidence')::numeric, 'employee_note', v_emp ->> 'note',
      'category_id', v_cat ->> 'id', 'category_method', v_cat ->> 'method',
      'category_confidence', (v_cat ->> 'confidence')::numeric, 'category_note', v_cat ->> 'note',
      'issued_on', d1 ->> 'v', 'expires_on', d2 ->> 'v',
      'reference_number', left(nullif(btrim(v_manifest ->> 'reference_number'), ''), 100),
      'date_error', coalesce(d1 ->> 'e', d2 ->> 'e')));
    insert into public.migration_rows (organisation_id, batch_id, row_number, raw, mapped, status)
    values (p_org, b.id, r.n, x, v_mapped, 'pending');
  end loop;

  -- The same file twice in the archive for the same employee.
  update public.migration_rows mr set duplicate_row = d.first_row
  from (select row_number, min(row_number) over (
          partition by mapped ->> 'employee_id', raw ->> 'crc32', raw ->> 'size') first_row
        from public.migration_rows where batch_id = b.id and status = 'pending' and mapped ->> 'employee_id' is not null) d
  where mr.batch_id = b.id and mr.row_number = d.row_number and d.first_row < d.row_number;

  for r in select row_number from public.migration_rows where batch_id = b.id and status = 'pending' loop
    perform private.doc_evaluate(b, r.row_number);
  end loop;
  update public.migration_rows set decision = 'skip' where batch_id = b.id and status = 'duplicate';
  update public.migration_batches set status = 'ready', validated_at = now() where id = b.id;
  perform private.migration_count(b.id);
  return b.id;
end $$;

-- A person's choice for one file. p: {"employee_id", "category_id", "issued_on",
-- "expires_on", "reference_number", "decision"}; only the keys given change.
create or replace function public.migration_set_document_row(p_batch uuid, p_row integer, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['ready']::public.migration_batch_status[]);
  r public.migration_rows;
  m jsonb;
  d jsonb;
begin
  if b.entity::text <> 'employee_documents' then raise exception 'This step is for document imports' using errcode = 'P0001'; end if;
  select * into r from public.migration_rows where batch_id = b.id and row_number = p_row for update;
  if not found or r.status not in ('valid', 'invalid', 'duplicate') then raise exception 'File not found' using errcode = 'P0002'; end if;
  m := r.mapped;
  if p ? 'employee_id' then
    if p ->> 'employee_id' is not null and not exists (
         select 1 from public.employees where id = private.try_uuid(p ->> 'employee_id') and organisation_id = b.organisation_id) then
      raise exception 'Employee not found' using errcode = 'P0002';
    end if;
    m := (m - 'employee_note') || jsonb_build_object('employee_id', p -> 'employee_id', 'employee_method', 'Chosen by you',
                                   'employee_confidence', 1, 'employee_confirmed', true);
  end if;
  if p ? 'category_id' then
    if p ->> 'category_id' is not null and not exists (
         select 1 from public.document_categories where id = private.try_uuid(p ->> 'category_id') and organisation_id = b.organisation_id and active) then
      raise exception 'Choose an active document category' using errcode = 'P0002';
    end if;
    m := (m - 'category_note') || jsonb_build_object('category_id', p -> 'category_id', 'category_method', 'Chosen by you',
                                   'category_confidence', 1, 'category_confirmed', true);
  end if;
  if p ? 'confirm' and (p ->> 'confirm')::boolean then
    m := m || '{"employee_confirmed": true, "category_confirmed": true}'::jsonb;
  end if;
  if p ? 'issued_on' or p ? 'expires_on' then
    m := m - 'date_error';
    if p ? 'issued_on' then
      d := private.migration_clean('date', p ->> 'issued_on', 10);
      m := m || jsonb_build_object('issued_on', d -> 'v');
      if d ? 'e' then m := m || jsonb_build_object('date_error', 'Issued: ' || (d ->> 'e')); end if;
    end if;
    if p ? 'expires_on' then
      d := private.migration_clean('date', p ->> 'expires_on', 10);
      m := m || jsonb_build_object('expires_on', d -> 'v');
      if d ? 'e' then m := m || jsonb_build_object('date_error', 'Expires: ' || (d ->> 'e')); end if;
    end if;
  end if;
  if p ? 'reference_number' then
    m := m || jsonb_build_object('reference_number', left(nullif(btrim(p ->> 'reference_number'), ''), 100));
  end if;
  update public.migration_rows set mapped = jsonb_strip_nulls(m),
    decision = case when p ->> 'decision' in ('import', 'skip') then p ->> 'decision' else decision end
  where batch_id = b.id and row_number = p_row;
  perform private.doc_evaluate(b, p_row);
  perform private.migration_count(b.id);
end $$;

-- ---------------------------------------------------------------------------
-- Recording uploaded files
-- ---------------------------------------------------------------------------
-- Called after the browser has uploaded one approved file to
-- <organisation>/<employee>/<uuid>.<ext>. Safe to call again for the same file.
create or replace function public.migration_import_document(p_batch uuid, p_row integer, p_path text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['importing']::public.migration_batch_status[]);
  r public.migration_rows;
  m jsonb;
  o record;
  v_mime text;
  v_size bigint;
  v_ext text := lower(substring(p_path from '\.([a-z]+)$'));
  v_id uuid;
  v_updated timestamptz;
  v_doc public.employee_documents;
begin
  if b.entity::text <> 'employee_documents' then raise exception 'This step is for document imports' using errcode = 'P0001'; end if;
  select * into r from public.migration_rows where batch_id = b.id and row_number = p_row for update;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  m := r.mapped;
  if r.status = 'imported' and m ->> 'storage_path' = p_path then return r.created_record_id; end if;
  if r.status not in ('valid', 'duplicate') or r.decision <> 'import' then
    raise exception 'This file isn''t approved for import' using errcode = 'P0001';
  end if;
  if not private.can_manage_documents(b.organisation_id, 'documents.upload', (m ->> 'employee_id')::uuid, (m ->> 'category_id')::uuid) then
    raise exception 'You can''t add documents in this category for this employee' using errcode = '42501';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> b.organisation_id::text or split_part(p_path, '/', 2) <> m ->> 'employee_id'
     or split_part(p_path, '/', 3) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|jpeg)$' then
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
     or (v_mime = 'application/pdf' and v_ext <> 'pdf') or (v_mime = 'image/png' and v_ext <> 'png')
     or (v_mime = 'image/jpeg' and v_ext not in ('jpg', 'jpeg')) then
    raise exception 'Upload a PDF, PNG or JPG file' using errcode = '22023';
  end if;
  if v_size is null or v_size < 1 or v_size > 10485760 or v_size <> (r.raw ->> 'size')::bigint then
    raise exception 'The uploaded file doesn''t match the one in the archive' using errcode = '22023';
  end if;

  insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type,
    size_bytes, issued_on, expires_on, reference_number, status, version, uploaded_by, source_batch_id, source_path)
  values (b.organisation_id, (m ->> 'employee_id')::uuid, (m ->> 'category_id')::uuid, p_path, m ->> 'file_name', v_mime,
    v_size, (m ->> 'issued_on')::date, (m ->> 'expires_on')::date, m ->> 'reference_number', 'imported', 1,
    (select auth.uid()), b.id, left(r.raw ->> 'path', 400))
  returning * into v_doc;
  perform private.document_event(v_doc, 'imported', 'Imported from ' || b.source_file_name || ': ' || left(r.raw ->> 'path', 300));
  select updated_at into v_updated from public.employee_documents where id = v_doc.id;
  update public.migration_rows set status = 'imported', created_record_id = v_doc.id, created_record_updated_at = v_updated,
         mapped = m || jsonb_build_object('storage_path', p_path)
   where batch_id = b.id and row_number = p_row;
  return v_doc.id;
end $$;

-- The server's content check failed (the file isn't what its name says):
-- remove the record again and mark the file failed. Returns the storage path
-- so the caller can delete the file.
create or replace function public.migration_discard_document(p_batch uuid, p_row integer, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['importing']::public.migration_batch_status[]);
  r public.migration_rows;
  d public.employee_documents;
begin
  select * into r from public.migration_rows where batch_id = b.id and row_number = p_row for update;
  if not found or r.status <> 'imported' then raise exception 'File not found' using errcode = 'P0002'; end if;
  select * into d from public.employee_documents where id = r.created_record_id for update;
  if found and d.source_batch_id = b.id and d.status = 'imported' and d.uploaded_by = (select auth.uid()) then
    delete from public.employee_documents where id = d.id;
  else
    raise exception 'File not found' using errcode = 'P0002';
  end if;
  update public.migration_rows set status = 'failed', created_record_id = null,
         note = left(coalesce(nullif(btrim(p_reason), ''), 'The file failed the content check'), 200)
   where batch_id = b.id and row_number = p_row;
  perform private.migration_count(b.id);
  return d.storage_path;
end $$;

-- A file the browser couldn't upload or that was refused: recorded as failed.
create or replace function public.migration_fail_document(p_batch uuid, p_row integer, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch, array['importing']::public.migration_batch_status[]);
begin
  update public.migration_rows set status = 'failed', note = left(coalesce(nullif(btrim(p_reason), ''), 'Couldn''t be imported'), 200)
   where batch_id = b.id and row_number = p_row and status in ('valid', 'duplicate') and decision = 'import';
  perform private.migration_count(b.id);
end $$;

-- Every approved file has been handled: skip the rest and reconcile.
create or replace function public.migration_finish_documents(p_batch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.migration_batches := private.migration_batch(p_batch, array['importing']::public.migration_batch_status[]);
  v_imported integer;
begin
  if b.entity::text <> 'employee_documents' then raise exception 'This step is for document imports' using errcode = 'P0001'; end if;
  if exists (select 1 from public.migration_rows where batch_id = b.id and status in ('valid', 'duplicate') and decision = 'import') then
    raise exception 'Some approved files haven''t been uploaded yet' using errcode = 'P0001';
  end if;
  update public.migration_rows set status = 'skipped', note = coalesce(note, 'Not selected for import')
   where batch_id = b.id and status in ('valid', 'duplicate', 'invalid', 'pending');
  perform private.migration_count(b.id);
  select imported_count into v_imported from public.migration_batches where id = b.id;
  update public.migration_batches set status = 'imported', imported_at = now(), retain_until = now() + interval '30 days',
    reconciliation = jsonb_build_object(
      'rows_in_file', row_count, 'imported', v_imported,
      'records_found', (select count(*) from public.employee_documents where source_batch_id = b.id),
      'skipped', skipped_count, 'invalid', 0, 'failed', failed_count, 'checked_at', now())
   where id = b.id;
end $$;

-- ---------------------------------------------------------------------------
-- Spreadsheet steps refuse document batches. The two steps that could run
-- on one (mapping and importing rows) move to the private schema unchanged
-- and are called through a guard.
-- ---------------------------------------------------------------------------
alter function public.migration_set_mapping(uuid, jsonb, jsonb) rename to migration_set_mapping_rows;
alter function public.migration_set_mapping_rows(uuid, jsonb, jsonb) set schema private;
alter function public.migration_import_chunk(uuid, integer) rename to migration_import_chunk_rows;
alter function public.migration_import_chunk_rows(uuid, integer) set schema private;

create or replace function public.migration_set_mapping(p_batch uuid, p_mapping jsonb, p_options jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch);
begin
  perform private.migration_require_rows_entity(b);
  perform private.migration_set_mapping_rows(p_batch, p_mapping, p_options);
end $$;

create or replace function public.migration_import_chunk(p_batch uuid, p_limit integer default 250)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.migration_batches := private.migration_batch(p_batch);
begin
  perform private.migration_require_rows_entity(b);
  return private.migration_import_chunk_rows(p_batch, p_limit);
end $$;

-- ---------------------------------------------------------------------------
-- Rollback (documents added)
-- ---------------------------------------------------------------------------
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
  d public.employee_documents;
  v_paths text[] := '{}';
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
    if b.entity::text = 'employee_documents' then
      select * into d from public.employee_documents
       where id = r.created_record_id and organisation_id = b.organisation_id and source_batch_id = b.id for update;
      if not found then
        update public.migration_rows set status = 'rolled_back', note = 'Already removed' where batch_id = b.id and row_number = r.row_number;
      elsif d.status <> 'imported' or d.updated_at is distinct from r.created_record_updated_at then
        update public.migration_rows set status = 'kept', note = 'Verified or changed after the import, so it was kept'
         where batch_id = b.id and row_number = r.row_number;
      elsif exists (select 1 from public.employee_documents x where x.replaces_id = d.id) then
        update public.migration_rows set status = 'kept', note = 'A newer version replaces it, so it was kept'
         where batch_id = b.id and row_number = r.row_number;
      else
        delete from public.employee_documents where id = d.id;
        v_paths := v_paths || d.storage_path;
        update public.migration_rows set status = 'rolled_back', mapped = coalesce(mapped, '{}') || jsonb_build_object('storage_path', d.storage_path)
         where batch_id = b.id and row_number = r.row_number;
      end if;
      v_done := v_done + 1;
      continue;
    end if;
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
    return jsonb_build_object('done', true, 'paths', to_jsonb(v_paths));
  end if;
  return jsonb_build_object('done', false, 'processed', v_done, 'paths', to_jsonb(v_paths),
    'remaining', (select count(*) from public.migration_rows where batch_id = b.id and status = 'imported'));
end $$;

-- Rolled-back or discarded import files can be removed by anyone who can
-- import for that organisation (the person who uploaded them may be someone else).
create or replace function private.can_remove_import_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not private.document_path_in_use(p_name) and exists (
    select 1 from public.migration_rows r join public.migration_batches b on b.id = r.batch_id
    where b.entity::text = 'employee_documents' and r.status in ('rolled_back', 'failed')
      and r.mapped ->> 'storage_path' = p_name
      and private.has_permission_unscoped(b.organisation_id, 'data.import'));
$$;

-- ---------------------------------------------------------------------------
-- Review: imported documents are verified (approved) or rejected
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
    if d.status not in ('submitted', 'under_review', 'imported') then
      raise exception 'Only submitted or imported documents can be approved' using errcode = 'P0001';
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
    if d.status not in ('submitted', 'under_review', 'imported') then
      raise exception 'Only submitted or imported documents can be rejected' using errcode = 'P0001';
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

-- Compliance: an imported document awaiting verification is on file but not valid.
create or replace function public.document_compliance(p_org uuid)
returns table (
  employee_id uuid, employee_name text, category_id uuid, category_name text, document_id uuid,
  state text, expires_on date, days_left integer, required boolean, restricted boolean,
  replacement_requested boolean, location_ids uuid[])
language sql stable security definer set search_path = '' as $$
  with today as (
    select (now() at time zone o.timezone)::date as d from public.organisations o where o.id = p_org
  ),
  emps as (
    select e.id, e.first_name || ' ' || e.last_name as name,
           coalesce((select array_agg(el.location_id) from public.employee_locations el where el.employee_id = e.id), '{}') as locs,
           (private.has_permission_unscoped(p_org, 'documents.view_restricted')
             or e.id in (select private.scoped_employee_ids('documents.view_restricted'))) as see_restricted
    from public.employees e
    where e.organisation_id = p_org and e.status <> 'inactive'
      and (private.has_permission_unscoped(p_org, 'documents.view')
           or e.id in (select private.scoped_employee_ids('documents.view')))
  ),
  cats as (
    select c.* from public.document_categories c where c.organisation_id = p_org
  ),
  docs as (
    select d.*, c.name as cname, c.required as creq, c.restricted as cres, c.reminder_days,
           case
             when d.status <> 'approved' then d.status::text
             when d.expires_on is null then 'valid'
             when d.expires_on < (select d from today) then 'expired'
             when d.expires_on <= (select d from today) + c.reminder_days then 'expiring'
             else 'valid'
           end as st
    from public.employee_documents d
    join cats c on c.id = d.category_id
    join emps e on e.id = d.employee_id
    where d.status in ('submitted', 'under_review', 'imported', 'approved', 'rejected')
      and (not c.restricted or e.see_restricted)
  )
  select d.employee_id, e.name, d.category_id, d.cname, d.id, d.st, d.expires_on,
         case when d.expires_on is not null then d.expires_on - (select d from today) end,
         d.creq, d.cres, d.replacement_requested_at is not null, e.locs
  from docs d join emps e on e.id = d.employee_id
  where not (d.st = 'rejected' and d.replaces_id is not null)
    and not (d.st in ('expired', 'expiring') and exists (
      select 1 from docs x where x.employee_id = d.employee_id and x.category_id = d.category_id and x.id <> d.id
        and x.st in ('valid', 'expiring') and coalesce(x.expires_on, 'infinity'::date) > coalesce(d.expires_on, '-infinity'::date)))
  union all
  select e.id, e.name, c.id, c.name, null, 'missing', null, null, true, c.restricted, false, e.locs
  from emps e cross join cats c
  where c.active and c.required and (not c.restricted or e.see_restricted)
    and not exists (select 1 from docs d where d.employee_id = e.id and d.category_id = c.id
                    and d.st in ('valid', 'expiring', 'submitted', 'under_review', 'imported'));
$$;

-- ---------------------------------------------------------------------------
-- Storage: rolled-back and discarded import files can be removed
-- ---------------------------------------------------------------------------
do $outer$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute $p$create policy "employee documents: remove rolled-back imports" on storage.objects for delete to authenticated
      using (bucket_id = 'employee-documents' and private.can_remove_import_file(name))$p$;
  end if;
end $outer$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.migration_create_document_batch(uuid, text, text, jsonb)', 'public.migration_set_document_row(uuid, integer, jsonb)',
    'public.migration_import_document(uuid, integer, text)', 'public.migration_discard_document(uuid, integer, text)',
    'public.migration_fail_document(uuid, integer, text)', 'public.migration_finish_documents(uuid)',
    'public.migration_rollback_chunk(uuid, text, integer)', 'public.review_employee_document(uuid, text, text)',
    'public.migration_set_mapping(uuid, jsonb, jsonb)', 'public.migration_import_chunk(uuid, integer)',
    'public.document_compliance(uuid)']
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
revoke all on function private.doc_match_prepare(uuid) from authenticated;
revoke all on function private.doc_match_employee(text[], text, boolean) from authenticated;
revoke all on function private.doc_match_category(text[], text, boolean) from authenticated;
revoke all on function private.doc_evaluate(public.migration_batches, integer) from authenticated;
revoke all on function private.migration_set_mapping_rows(uuid, jsonb, jsonb) from authenticated;
revoke all on function private.migration_import_chunk_rows(uuid, integer) from authenticated;
