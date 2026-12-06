-- =============================================================================
-- 1.2.4 — Who opened which document (in-app preview and download)
--
-- Previewing makes opening a document a routine action, so each preview and
-- download is recorded: who, which document, when, and how. Entries are
-- append-only and readable by people with audit.view for the organisation.
-- They're kept in their own table so routine viewing doesn't flood the
-- activity feed, and they survive the document being deleted (no foreign
-- key), so the history stays complete.
--
-- Entries are written only through log_document_access(), which first
-- checks that the caller can see the document with exactly the same rule as
-- the employee_documents read policy (private.can_view_document; a test
-- compares the two for every user and document).
-- =============================================================================

create table public.document_access_events (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  document_id      uuid not null,
  employee_id      uuid not null,
  actor_user_id    uuid not null,
  action           text not null check (action in ('viewed', 'downloaded')),
  created_at       timestamptz not null default now()
);
create index document_access_events_doc_idx on public.document_access_events (document_id, created_at desc);
create index document_access_events_org_idx on public.document_access_events (organisation_id, created_at desc);

alter table public.document_access_events enable row level security;
create policy dae_select on public.document_access_events for select to authenticated
  using (organisation_id in (select private.orgs_with_permission_unscoped('audit.view')));
revoke all on table public.document_access_events from anon;
revoke insert, update, delete, truncate, references, trigger on table public.document_access_events from authenticated;
grant select on table public.document_access_events to authenticated;

-- The employee_documents read policy (ed_select), as a function of one row.
create or replace function private.can_view_document(p_document uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.employee_documents d
    where d.id = p_document
      and (d.status <> 'draft' or d.uploaded_by = (select auth.uid()))
      and (
        (d.employee_id in (select private.my_employee_ids())
          and d.category_id in (select private.employee_visible_category_ids()))
        or (
          ((d.organisation_id in (select private.orgs_with_permission_unscoped('documents.view')))
            or (d.employee_id in (select private.scoped_employee_ids('documents.view'))))
          and ((d.category_id not in (select private.restricted_category_ids()))
            or (d.organisation_id in (select private.orgs_with_permission_unscoped('documents.view_restricted')))
            or (d.employee_id in (select private.scoped_employee_ids('documents.view_restricted'))))
        )
      ));
$$;

-- Record a preview or download. Repeats by the same person within a minute
-- (reopening, retrying, renewing an expired link) are recorded once.
create or replace function public.log_document_access(p_document uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.employee_documents;
  v_uid uuid := (select auth.uid());
begin
  if p_action not in ('viewed', 'downloaded') then raise exception 'Invalid action' using errcode = '22023'; end if;
  if v_uid is null or not private.can_view_document(p_document) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  select * into d from public.employee_documents where id = p_document;
  if exists (select 1 from public.document_access_events
             where document_id = d.id and actor_user_id = v_uid and action = p_action
               and created_at > now() - interval '1 minute') then
    return;
  end if;
  insert into public.document_access_events (organisation_id, document_id, employee_id, actor_user_id, action)
  values (d.organisation_id, d.id, d.employee_id, v_uid, p_action);
end $$;

-- Recent access to one document, with names, for people with audit.view.
create or replace function public.document_access_history(p_document uuid, p_limit integer default 20)
returns table (action text, created_at timestamptz, actor_name text)
language sql stable security definer set search_path = '' as $$
  select a.action, a.created_at, coalesce(p.full_name, 'Unknown user')
  from public.document_access_events a
  left join public.user_profiles p on p.id = a.actor_user_id
  where a.document_id = p_document
    and a.organisation_id in (select private.orgs_with_permission_unscoped('audit.view'))
    and private.can_view_document(p_document)
  order by a.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

do $$
declare f text;
begin
  foreach f in array array['public.log_document_access(uuid, text)', 'public.document_access_history(uuid, integer)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
grant execute on function private.can_view_document(uuid) to authenticated, service_role;
revoke all on function private.can_view_document(uuid) from public;
