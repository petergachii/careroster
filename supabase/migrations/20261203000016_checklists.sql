-- 0016 Participant-specific shift checklists (CareRoster 1.0.8)
--   * checklist_templates / checklist_template_items: configured by administrators,
--     targeted at a support type, a participant, or both
--   * shift_checklists / shift_checklist_items: a SNAPSHOT copied onto the shift when
--     work starts, so later template edits never change what a worker was asked to do
--   * checklist_responses: one answer per item (completed, not completed, not
--     applicable, participant declined, unable to complete) + explanation + observation
-- Workers see a shift's checklist only once they are assigned/accepted (not merely offered).

create type public.checklist_status as enum
  ('completed', 'not_completed', 'not_applicable', 'participant_declined', 'unable_to_complete');

create table public.checklist_templates (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  name             text not null check (char_length(name) between 2 and 120),
  description      text check (char_length(description) <= 1000),
  support_type_id  uuid,
  participant_id   uuid,
  active           boolean not null default true,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, support_type_id) references public.support_types (organisation_id, id) on delete cascade,
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete cascade
);
create index checklist_templates_org_idx on public.checklist_templates (organisation_id) where active;
create index checklist_templates_support_type_idx on public.checklist_templates (organisation_id, support_type_id) where support_type_id is not null;
create index checklist_templates_participant_idx on public.checklist_templates (organisation_id, participant_id) where participant_id is not null;
create index checklist_templates_created_by_idx on public.checklist_templates (created_by) where created_by is not null;

create table public.checklist_template_items (
  id                   uuid primary key default gen_random_uuid(),
  organisation_id      uuid not null,
  template_id          uuid not null,
  position             smallint not null default 0,
  label                text not null check (char_length(label) between 2 and 200),
  guidance             text check (char_length(guidance) <= 1000),
  requires_explanation boolean not null default true,   -- explain anything other than completed / not applicable
  required_credential  public.certification_kind,       -- e.g. medication: only workers holding it may mark it completed
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  foreign key (organisation_id, template_id) references public.checklist_templates (organisation_id, id) on delete cascade
);
create index checklist_template_items_template_idx on public.checklist_template_items (template_id, position);
create index checklist_template_items_org_idx on public.checklist_template_items (organisation_id, template_id);

create table public.shift_checklists (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  shift_id         uuid not null,
  template_id      uuid,
  name             text not null,
  started_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (shift_id, template_id),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, template_id) references public.checklist_templates (organisation_id, id) on delete set null (template_id)
);
create index shift_checklists_org_shift_idx on public.shift_checklists (organisation_id, shift_id);
create index shift_checklists_template_idx on public.shift_checklists (organisation_id, template_id) where template_id is not null;
create index shift_checklists_started_by_idx on public.shift_checklists (started_by) where started_by is not null;

create table public.shift_checklist_items (
  id                   uuid primary key default gen_random_uuid(),
  organisation_id      uuid not null,
  shift_checklist_id   uuid not null,
  position             smallint not null,
  label                text not null,
  guidance             text,
  requires_explanation boolean not null,
  required_credential  public.certification_kind,
  unique (organisation_id, id),
  foreign key (organisation_id, shift_checklist_id) references public.shift_checklists (organisation_id, id) on delete cascade
);
create index shift_checklist_items_checklist_idx on public.shift_checklist_items (shift_checklist_id, position);
create index shift_checklist_items_org_idx on public.shift_checklist_items (organisation_id, shift_checklist_id);

create table public.checklist_responses (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  item_id           uuid not null unique,
  status            public.checklist_status not null,
  explanation       text check (char_length(explanation) <= 1000),
  observation       text check (char_length(observation) <= 2000),
  responded_by      uuid references auth.users(id) on delete set null,
  employee_id       uuid,
  responded_at      timestamptz not null default now(),
  foreign key (organisation_id, item_id) references public.shift_checklist_items (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete restrict
);
create index checklist_responses_org_idx on public.checklist_responses (organisation_id);
create index checklist_responses_by_idx on public.checklist_responses (responded_by) where responded_by is not null;
create index checklist_responses_employee_idx on public.checklist_responses (organisation_id, employee_id) where employee_id is not null;

create trigger set_updated_at before update on public.checklist_templates for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.checklist_template_items for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.checklist_templates for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.checklist_template_items for each row execute function private.audit_row();
-- Observations can include health information: keep only who/when in the audit log.
create trigger audit after insert or update or delete on public.checklist_responses for each row execute function private.audit_row('redact');

-- Shifts the caller is CONFIRMED on (assigned/accepted) — narrower than my_assigned_shift_ids.
create or replace function private.my_confirmed_shift_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.shift_id from public.shift_assignments a
  where a.employee_id in (select private.my_employee_ids()) and a.status in ('assigned', 'accepted');
$$;
revoke all on function private.my_confirmed_shift_ids() from public;
grant execute on function private.my_confirmed_shift_ids() to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.checklist_templates      enable row level security;
alter table public.checklist_template_items enable row level security;
alter table public.shift_checklists         enable row level security;
alter table public.shift_checklist_items    enable row level security;
alter table public.checklist_responses      enable row level security;
revoke all on public.checklist_templates, public.checklist_template_items, public.shift_checklists,
  public.shift_checklist_items, public.checklist_responses from anon;
grant select, insert, update, delete on public.checklist_templates, public.checklist_template_items to authenticated;
revoke insert, update, delete on public.shift_checklists, public.shift_checklist_items, public.checklist_responses from authenticated;
grant select on public.shift_checklists, public.shift_checklist_items, public.checklist_responses to authenticated;

-- Templates: managers read; administrators write.
create policy ct_select on public.checklist_templates for select to authenticated using (private.can_manage(organisation_id));
create policy ct_insert on public.checklist_templates for insert to authenticated with check (private.is_admin(organisation_id));
create policy ct_update on public.checklist_templates for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy cti_select on public.checklist_template_items for select to authenticated using (private.can_manage(organisation_id));
create policy cti_insert on public.checklist_template_items for insert to authenticated with check (private.is_admin(organisation_id));
create policy cti_update on public.checklist_template_items for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));
create policy cti_delete on public.checklist_template_items for delete to authenticated using (private.is_admin(organisation_id));

-- Shift checklists: managers, and workers confirmed on that shift.
create policy sc_select on public.shift_checklists for select to authenticated
  using (organisation_id in (select private.managed_org_ids()) or shift_id in (select private.my_confirmed_shift_ids()));
create policy sci_select on public.shift_checklist_items for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or shift_checklist_id in (select c.id from public.shift_checklists c where c.shift_id in (select private.my_confirmed_shift_ids())));
create policy cr_select on public.checklist_responses for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or item_id in (select i.id from public.shift_checklist_items i join public.shift_checklists c on c.id = i.shift_checklist_id
                        where c.shift_id in (select private.my_confirmed_shift_ids())));

-- ---------------------------------------------------------------------------
-- Start the checklists for a shift (idempotent). Matching templates: active,
-- with support_type_id null or equal to the shift's, and participant_id null or
-- one of the shift's participants; templates with neither are not auto-applied.
-- ---------------------------------------------------------------------------
create or replace function public.start_shift_checklists(p_shift uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  t record;
  v_list uuid;
  n int := 0;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not (private.can_manage(s.organisation_id) or p_shift in (select private.my_confirmed_shift_ids())) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled', 'draft') then
    raise exception 'This shift is %', s.status using errcode = 'P0001';
  end if;
  for t in
    select ct.* from public.checklist_templates ct
    where ct.organisation_id = s.organisation_id and ct.active
      and (ct.support_type_id is not null or ct.participant_id is not null)
      and (ct.support_type_id is null or ct.support_type_id = s.support_type_id)
      and (ct.participant_id is null or ct.participant_id in (select participant_id from public.shift_participants where shift_id = s.id))
      and not exists (select 1 from public.shift_checklists sc where sc.shift_id = s.id and sc.template_id = ct.id)
    order by ct.participant_id nulls first, ct.name
  loop
    insert into public.shift_checklists (organisation_id, shift_id, template_id, name, started_by)
    values (s.organisation_id, s.id, t.id, t.name, (select auth.uid()))
    returning id into v_list;
    insert into public.shift_checklist_items (organisation_id, shift_checklist_id, position, label, guidance, requires_explanation, required_credential)
    select s.organisation_id, v_list, i.position, i.label, i.guidance, i.requires_explanation, i.required_credential
    from public.checklist_template_items i where i.template_id = t.id order by i.position, i.created_at;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Record (or change) the answer for one checklist item.
create or replace function public.save_checklist_response(
  p_item uuid, p_status public.checklist_status, p_explanation text default null, p_observation text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i public.shift_checklist_items;
  c public.shift_checklists;
  s public.shifts;
  v_manager boolean;
  v_emp uuid;
  t public.shift_attendance;
begin
  select * into i from public.shift_checklist_items where id = p_item;
  if not found then raise exception 'Checklist item not found' using errcode = 'P0002'; end if;
  select * into c from public.shift_checklists where id = i.shift_checklist_id;
  select * into s from public.shifts where id = c.shift_id;
  v_manager := private.can_manage(s.organisation_id);

  if not v_manager then
    select a.employee_id into v_emp from public.shift_assignments a
    where a.shift_id = s.id and a.status in ('assigned', 'accepted') and a.employee_id in (select private.my_employee_ids());
    if v_emp is null then raise exception 'Checklist item not found' using errcode = 'P0002'; end if;
    select * into t from public.shift_attendance where shift_id = s.id and employee_id = v_emp;
    if t.clock_in_at is null then
      raise exception 'Clock in before completing the checklist' using errcode = 'P0001';
    end if;
    if t.clock_out_at is not null and now() > t.clock_out_at + interval '12 hours' then
      raise exception 'The checklist closed 12 hours after you clocked out. Ask your coordinator to update it' using errcode = 'P0001';
    end if;
    if p_status = 'completed' and i.required_credential is not null and not exists (
         select 1 from public.employee_certifications ec
         where ec.employee_id = v_emp and ec.kind = i.required_credential
           and (ec.expires_on is null or ec.expires_on >= (now() at time zone 'utc')::date)) then
      raise exception 'This task needs a current % credential. Choose "Unable to complete" and explain', replace(i.required_credential::text, '_', ' ')
        using errcode = '42501';
    end if;
  end if;

  if i.requires_explanation and p_status in ('not_completed', 'participant_declined', 'unable_to_complete')
     and coalesce(char_length(btrim(p_explanation)), 0) < 3 then
    raise exception 'Explain why this wasn''t completed' using errcode = '22023';
  end if;

  insert into public.checklist_responses (organisation_id, item_id, status, explanation, observation, responded_by, employee_id, responded_at)
  values (s.organisation_id, i.id, p_status, nullif(btrim(p_explanation), ''), nullif(btrim(p_observation), ''), (select auth.uid()), v_emp, now())
  on conflict (item_id) do update
    set status = excluded.status, explanation = excluded.explanation, observation = excluded.observation,
        responded_by = excluded.responded_by, employee_id = coalesce(excluded.employee_id, public.checklist_responses.employee_id),
        responded_at = excluded.responded_at;
end $$;

revoke all on function public.start_shift_checklists(uuid) from public, anon;
revoke all on function public.save_checklist_response(uuid, public.checklist_status, text, text) from public, anon;
grant execute on function public.start_shift_checklists(uuid) to authenticated;
grant execute on function public.save_checklist_response(uuid, public.checklist_status, text, text) to authenticated;
