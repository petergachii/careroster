-- =============================================================================
-- 1.1.6 — Document expiry: dashboard data, reminders and rostering checks
--
--   * document_compliance(org): one row per current document, plus a "missing"
--     row for each required category an employee has nothing for. The expiry
--     dashboard reads it; a later compliance module can reuse it as is.
--   * Daily reminders (pg_cron) when an approved document enters its
--     category's "expires soon" window and again when it expires. Sent once
--     each, recorded in document_reminders.
--   * Rostering: an approved document in a category linked to a credential
--     type now satisfies a support type's credential requirement, and
--     categories marked "blocks rostering" raise a conflict when the worker has
--     no valid approved document on the day of the shift. Conflicts keep the
--     existing override rules. Off by default for every category.
-- =============================================================================

alter table public.document_categories add column blocks_rostering boolean not null default false;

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
      employee_can_upload, employee_can_view, restricted, required, reminder_days, certification_kind, active, sort_order,
      blocks_rostering)
    values (p_org, btrim(p ->> 'name'), nullif(btrim(coalesce(p ->> 'description', '')), ''),
      coalesce(nullif(p ->> 'expiry_rule', ''), 'optional')::public.document_expiry_rule,
      coalesce((p ->> 'requires_review')::boolean, true), v_upload, v_view,
      coalesce((p ->> 'restricted')::boolean, false), coalesce((p ->> 'required')::boolean, false),
      coalesce((p ->> 'reminder_days')::smallint, 30), nullif(p ->> 'certification_kind', '')::public.certification_kind,
      coalesce((p ->> 'active')::boolean, true),
      coalesce((p ->> 'sort_order')::smallint,
               (select coalesce(max(sort_order), 0) + 10 from public.document_categories where organisation_id = p_org)),
      coalesce((p ->> 'blocks_rostering')::boolean, false))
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
      active = coalesce((p ->> 'active')::boolean, active),
      blocks_rostering = coalesce((p ->> 'blocks_rostering')::boolean, blocks_rostering)
    where id = v_id and organisation_id = p_org;
    if not found then raise exception 'Category not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Compliance rows (expiry dashboard)
-- ---------------------------------------------------------------------------
-- state: valid | expiring | expired | submitted | under_review | rejected | missing
-- Only employees whose documents the caller may see; restricted categories
-- only with documents.view_restricted. Inactive employees are left out.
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
    where d.status in ('submitted', 'under_review', 'approved', 'rejected')
      and (not c.restricted or e.see_restricted)
  )
  select d.employee_id, e.name, d.category_id, d.cname, d.id, d.st, d.expires_on,
         case when d.expires_on is not null then d.expires_on - (select d from today) end,
         d.creq, d.cres, d.replacement_requested_at is not null, e.locs
  from docs d join emps e on e.id = d.employee_id
  -- A rejected upload that replaced something is shown through the document it replaced.
  where not (d.st = 'rejected' and d.replaces_id is not null)
    -- An old document is not a problem once a later one in the same category is approved.
    and not (d.st in ('expired', 'expiring') and exists (
      select 1 from docs x where x.employee_id = d.employee_id and x.category_id = d.category_id and x.id <> d.id
        and x.st in ('valid', 'expiring') and coalesce(x.expires_on, 'infinity'::date) > coalesce(d.expires_on, '-infinity'::date)))
  union all
  select e.id, e.name, c.id, c.name, null, 'missing', null, null, true, c.restricted, false, e.locs
  from emps e cross join cats c
  where c.active and c.required and (not c.restricted or e.see_restricted)
    and not exists (select 1 from docs d where d.employee_id = e.id and d.category_id = c.id
                    and d.st in ('valid', 'expiring', 'submitted', 'under_review'));
$$;
revoke all on function public.document_compliance(uuid) from public, anon;
grant execute on function public.document_compliance(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Reminders
-- ---------------------------------------------------------------------------
create table public.document_reminders (
  organisation_id uuid not null,
  document_id     uuid not null,
  kind            text not null check (kind in ('expiring', 'expired')),
  sent_at         timestamptz not null default now(),
  primary key (document_id, kind),
  foreign key (organisation_id, document_id) references public.employee_documents (organisation_id, id) on delete cascade
);
alter table public.document_reminders enable row level security;
-- No client access: written only by the daily job.

-- Sends each reminder once. Returns how many documents were reminded about.
create or replace function private.send_document_reminders()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; doc public.employee_documents; v_n integer := 0; v_owner uuid;
begin
  for r in
    select d.*, c.name as cname, c.employee_can_view,
           case when d.expires_on < (now() at time zone o.timezone)::date then 'expired' else 'expiring' end as kind
    from public.employee_documents d
    join public.document_categories c on c.id = d.category_id and c.active
    join public.employees e on e.id = d.employee_id and e.status <> 'inactive'
    join public.organisations o on o.id = d.organisation_id
    where d.status = 'approved' and d.expires_on is not null
      and d.expires_on <= (now() at time zone o.timezone)::date + c.reminder_days
      -- Nothing to remind about once a later document in the category is approved.
      and not exists (select 1 from public.employee_documents n
                      where n.employee_id = d.employee_id and n.category_id = d.category_id and n.id <> d.id
                        and n.status = 'approved' and coalesce(n.expires_on, 'infinity'::date) > d.expires_on)
      and not exists (select 1 from public.document_reminders x
                      where x.document_id = d.id
                        and x.kind = case when d.expires_on < (now() at time zone o.timezone)::date then 'expired' else 'expiring' end)
  loop
    select * into doc from public.employee_documents where id = r.id;
    insert into public.document_reminders (organisation_id, document_id, kind) values (r.organisation_id, r.id, r.kind)
    on conflict do nothing;
    if r.employee_can_view then
      select user_id into v_owner from public.employees where id = r.employee_id;
      perform private.notify(r.organisation_id, v_owner,
        case when r.kind = 'expired' then 'document_expired' else 'document_expiring' end::public.notification_type,
        case when r.kind = 'expired' then r.cname || ' has expired' else r.cname || ' expires soon' end,
        'Expiry date ' || to_char(r.expires_on, 'DD/MM/YYYY') || '. Upload a new version under My profile.',
        'employee_document', r.id);
    end if;
    perform private.notify(r.organisation_id, m,
      case when r.kind = 'expired' then 'document_expired' else 'document_expiring' end::public.notification_type,
      case when r.kind = 'expired' then r.cname || ' has expired' else r.cname || ' expires soon' end,
      (select first_name || ' ' || last_name from public.employees where id = r.employee_id)
        || ' · expiry ' || to_char(r.expires_on, 'DD/MM/YYYY'),
      'employee_document', r.id)
    from private.document_reviewer_ids(doc) m;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function private.send_document_reminders() from public, authenticated;

-- Every day at 07:15 Melbourne/Sydney summer time (20:15 UTC). Skipped where
-- pg_cron is not installed (local test database).
do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('careroster-document-reminders', '15 20 * * *', 'select private.send_document_reminders()');
  end if;
end $outer$;

-- ---------------------------------------------------------------------------
-- Rostering checks
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_shift_conflicts(p_shift uuid, p_employee uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  e public.employees;
  tz text;
  v_out jsonb := '[]'::jsonb;
  r record;
  local_start timestamp;
  local_end timestamp;
  d date;
  seg_start timestamp;
  seg_end timestamp;
  covered boolean := true;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or not private.has_permission_at(s.organisation_id, 'shifts.view_all', s.service_location_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  select * into e from public.employees where id = p_employee and organisation_id = s.organisation_id;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  select timezone into tz from public.organisations where id = s.organisation_id;

  if e.status <> 'active' then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','worker_inactive','message', 'Worker is ' || replace(e.status::text,'_',' ')));
  end if;

  if e.ndis_screening_status <> 'cleared'
     or (e.ndis_screening_expiry is not null and e.ndis_screening_expiry < (s.starts_at at time zone tz)::date) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','screening_not_cleared',
      'message','NDIS Worker Screening Check is not cleared or expires before this shift'));
  end if;

  -- Credentials required by the shift's support type: held, and not expiring before the shift.
  for r in
    select req.kind from public.support_type_requirements req
    where req.support_type_id = s.support_type_id and req.mandatory
      and not exists (
        select 1 from public.employee_certifications c
        where c.employee_id = p_employee and c.kind = req.kind
          and (c.expires_on is null or c.expires_on >= (s.starts_at at time zone tz)::date))
      -- An approved document in a category that counts as this credential also satisfies it.
      and not exists (
        select 1 from public.employee_documents d
        join public.document_categories dc on dc.id = d.category_id
        where d.employee_id = p_employee and dc.certification_kind = req.kind and d.status = 'approved'
          and (d.expires_on is null or d.expires_on >= (s.starts_at at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','missing_credential','kind', r.kind,
      'message','Missing or expired credential required for this support type: ' || replace(r.kind::text, '_', ' ')));
  end loop;

  -- Document categories the organisation set to block rostering: the worker
  -- needs an approved document that is still valid on the day of the shift.
  for r in
    select dc.name,
           exists (select 1 from public.employee_documents d
                   where d.employee_id = p_employee and d.category_id = dc.id and d.status = 'approved') as held
    from public.document_categories dc
    where dc.organisation_id = s.organisation_id and dc.active and dc.blocks_rostering
      and not exists (
        select 1 from public.employee_documents d
        where d.employee_id = p_employee and d.category_id = dc.id and d.status = 'approved'
          and (d.expires_on is null or d.expires_on >= (s.starts_at at time zone tz)::date))
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'code', case when r.held then 'document_expired' else 'document_missing' end,
      'message', case when r.held then r.name || ' has expired by the day of this shift'
                      else 'No approved ' || r.name || ' on file' end));
  end loop;

  -- Overlapping live assignments
  for r in
    select o.id, o.title, o.starts_at,
           exists (select 1 from public.shift_participants op where op.shift_id = o.id
                   and op.participant_id not in (select sp.participant_id from public.shift_participants sp where sp.shift_id = s.id)) as other_participants
    from public.shift_assignments a
    join public.shifts o on o.id = a.shift_id
    where a.employee_id = p_employee
      and a.status in ('offered','assigned','accepted')
      and o.id <> s.id
      and o.status <> 'cancelled'
      and o.starts_at < s.ends_at and o.ends_at > s.starts_at
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','overlapping_shift','shift_id', r.id,
      'message','Overlaps "' || r.title || '" at ' || to_char(r.starts_at at time zone tz, 'HH24:MI')));
    if r.other_participants then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','multiple_participants','shift_id', r.id,
        'message','Worker would be supporting different participants at the same time'));
    end if;
  end loop;

  -- Unavailability and leave
  for r in
    select u.kind, u.status from public.employee_unavailability u
    where u.employee_id = p_employee and u.status in ('approved','pending')
      and u.starts_at < s.ends_at and u.ends_at > s.starts_at
  loop
    if r.status = 'approved' then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','unavailable',
        'message', case when r.kind = 'leave' then 'Worker is on approved leave' else 'Worker marked as unavailable' end));
    else
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','leave_pending','message','Worker has a pending leave request'));
    end if;
  end loop;

  -- Weekly availability, evaluated in the organisation's local time.
  if not exists (select 1 from public.employee_availability where employee_id = p_employee) then
    v_out := v_out || jsonb_build_array(jsonb_build_object('code','no_availability','message','Worker has no availability recorded'));
  else
    local_start := s.starts_at at time zone tz;
    local_end   := s.ends_at   at time zone tz;
    d := local_start::date;
    while d < local_end::date or (d = local_end::date and local_end > d::timestamp) loop
      seg_start := greatest(local_start, d::timestamp);
      seg_end   := least(local_end, (d + 1)::timestamp);
      if not exists (
        select 1 from public.employee_availability av
        where av.employee_id = p_employee
          and av.day_of_week = extract(dow from d)::int
          and (av.effective_from is null or av.effective_from <= d)
          and (av.effective_to   is null or av.effective_to   >= d)
          and av.start_time <= seg_start::time
          and (av.end_time = time '00:00'
               or (seg_end < (d + 1)::timestamp and av.end_time >= seg_end::time))
      ) then
        covered := false;
      end if;
      d := d + 1;
    end loop;
    if not covered then
      v_out := v_out || jsonb_build_array(jsonb_build_object('code','outside_availability','message','Shift is outside the worker''s recorded availability'));
    end if;
  end if;

  return v_out;
end $function$;
