-- 0018 Structured progress notes (CareRoster 1.0.9)
--   * progress_note_sections: configurable per organisation (seeded with 14 sections);
--     each can be required always or only for chosen support types
--   * progress_notes: one per worker, participant and shift; draft -> submitted ->
--     (returned -> submitted) -> approved (approval optional per organisation)
--   * submitted/approved content is never overwritten: changes are amendments that
--     keep the previous text (progress_note_amendments), plus an activity history
--   * AI assistant: an organisation flag only. No provider is connected; nothing is
--     sent anywhere (see src/lib/ai/note-assistant.ts).

alter table public.organisations
  add column notes_require_approval boolean not null default false,
  add column ai_note_assistant_enabled boolean not null default false;

create type public.note_status as enum ('draft', 'submitted', 'returned', 'approved');

create table public.progress_note_sections (
  id                         uuid primary key default gen_random_uuid(),
  organisation_id            uuid not null references public.organisations(id) on delete cascade,
  code                       text not null check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label                      text not null check (char_length(label) between 2 and 80),
  guidance                   text check (char_length(guidance) <= 500),
  position                   smallint not null default 0,
  active                     boolean not null default true,
  required                   boolean not null default false,
  required_support_type_ids  uuid[] not null default '{}',
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (organisation_id, code)
);
create index progress_note_sections_org_idx on public.progress_note_sections (organisation_id, position);

create or replace function private.seed_note_sections(p_org uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.progress_note_sections (organisation_id, code, label, guidance, position, required)
  select p_org, v.code, v.label, v.guidance, v.pos, v.req
  from (values
    ('presentation', 'General presentation and mood', 'How the participant presented. Describe what you saw and heard.', 1, true),
    ('activities', 'Activities completed', 'What was done during the shift.', 2, true),
    ('personal_care', 'Personal care provided', null, 3, false),
    ('meals_fluids', 'Meals and fluids', 'What was eaten and drunk, and how much.', 4, false),
    ('community', 'Community participation', null, 5, false),
    ('choices', 'Participant choices and preferences', 'Choices the participant made and how they were respected.', 6, false),
    ('goals', 'Progress towards goals', 'Link what happened to the participant''s goals.', 7, false),
    ('behaviours', 'Behaviours of concern', 'Only if observed. Describe the behaviour objectively.', 8, false),
    ('antecedents', 'Antecedents and circumstances', 'What happened before, and the setting.', 9, false),
    ('strategies', 'Strategies and responses used', 'What you did and how the participant responded.', 10, false),
    ('medication', 'Medication-related observations', 'Only where relevant and authorised. Record what you observed or did — never guess.', 11, false),
    ('staff_communication', 'Communication with other staff', null, 12, false),
    ('incidents', 'Incidents or injuries', 'Report incidents through your incident process as well.', 13, false),
    ('follow_up', 'Follow-up required', 'Anything the next worker or the coordinator must do.', 14, false)
  ) v(code, label, guidance, pos, req)
  where not exists (select 1 from public.progress_note_sections s where s.organisation_id = p_org);
$$;

create or replace function private.on_organisation_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_support_types(new.id);
  perform private.seed_note_sections(new.id);
  return new;
end $$;

select private.seed_note_sections(id) from public.organisations;

create table public.progress_notes (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  shift_id         uuid not null,
  participant_id   uuid not null,
  assignment_id    uuid not null,
  employee_id      uuid not null,
  status           public.note_status not null default 'draft',
  content          jsonb not null default '{}'::jsonb,
  version          integer not null default 1,
  submitted_at     timestamptz,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  review_comment   text check (char_length(review_comment) <= 2000),
  approved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (assignment_id, participant_id),
  check (jsonb_typeof(content) = 'object'),
  check (status = 'draft' or submitted_at is not null),
  foreign key (organisation_id, shift_id) references public.shifts (organisation_id, id) on delete cascade,
  foreign key (organisation_id, participant_id) references public.participants (organisation_id, id) on delete restrict,
  foreign key (organisation_id, assignment_id) references public.shift_assignments (organisation_id, id) on delete cascade,
  foreign key (organisation_id, employee_id) references public.employees (organisation_id, id) on delete restrict
);
create index progress_notes_org_status_idx on public.progress_notes (organisation_id, status, submitted_at desc);
create index progress_notes_shift_idx on public.progress_notes (organisation_id, shift_id);
create index progress_notes_participant_idx on public.progress_notes (organisation_id, participant_id, created_at desc);
create index progress_notes_employee_idx on public.progress_notes (organisation_id, employee_id, status);
create index progress_notes_reviewed_by_idx on public.progress_notes (reviewed_by) where reviewed_by is not null;

create table public.progress_note_amendments (
  id                bigint generated always as identity primary key,
  organisation_id   uuid not null,
  note_id           uuid not null,
  from_version      integer not null,
  previous_content  jsonb not null,
  new_content       jsonb not null,
  reason            text not null check (char_length(btrim(reason)) between 5 and 1000),
  amended_by        uuid references auth.users(id) on delete set null,
  amended_at        timestamptz not null default now(),
  foreign key (organisation_id, note_id) references public.progress_notes (organisation_id, id) on delete cascade
);
create index progress_note_amendments_note_idx on public.progress_note_amendments (note_id, id);
create index progress_note_amendments_org_idx on public.progress_note_amendments (organisation_id, note_id);
create index progress_note_amendments_by_idx on public.progress_note_amendments (amended_by) where amended_by is not null;

create table public.progress_note_activity (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  note_id          uuid not null,
  action           text not null check (action in ('submitted', 'returned', 'resubmitted', 'approved', 'amended')),
  comment          text,
  actor_user_id    uuid references auth.users(id) on delete set null,
  occurred_at      timestamptz not null default now(),
  foreign key (organisation_id, note_id) references public.progress_notes (organisation_id, id) on delete cascade
);
create index progress_note_activity_note_idx on public.progress_note_activity (note_id, id);
create index progress_note_activity_org_idx on public.progress_note_activity (organisation_id, note_id);
create index progress_note_activity_actor_idx on public.progress_note_activity (actor_user_id) where actor_user_id is not null;

-- Defence in depth: content of a submitted/approved note can only change inside amend_progress_note().
create or replace function private.guard_note_content()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status in ('submitted', 'approved') and new.content is distinct from old.content
     and coalesce(current_setting('app.note_amendment', true), '') <> 'on' then
    raise exception 'Submitted notes can only be changed by an amendment' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_note_content before update on public.progress_notes
  for each row execute function private.guard_note_content();

create trigger set_updated_at before update on public.progress_note_sections for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.progress_notes for each row execute function private.set_updated_at();
create trigger audit after insert or update or delete on public.progress_note_sections for each row execute function private.audit_row();
-- Note text is health information: the audit log records who/when only.
create trigger audit after insert or update or delete on public.progress_notes for each row execute function private.audit_row('redact');

-- ---------------------------------------------------------------------------
-- RLS: notes are visible to managers and to their author only.
-- ---------------------------------------------------------------------------
alter table public.progress_note_sections   enable row level security;
alter table public.progress_notes           enable row level security;
alter table public.progress_note_amendments enable row level security;
alter table public.progress_note_activity   enable row level security;
revoke all on public.progress_note_sections, public.progress_notes, public.progress_note_amendments, public.progress_note_activity from anon;
grant select, insert, update on public.progress_note_sections to authenticated;
revoke insert, update, delete on public.progress_notes, public.progress_note_amendments, public.progress_note_activity from authenticated;
grant select on public.progress_notes, public.progress_note_amendments, public.progress_note_activity to authenticated;

create policy pns_select on public.progress_note_sections for select to authenticated using (private.is_member(organisation_id));
create policy pns_insert on public.progress_note_sections for insert to authenticated with check (private.is_admin(organisation_id));
create policy pns_update on public.progress_note_sections for update to authenticated using (private.is_admin(organisation_id)) with check (private.is_admin(organisation_id));

create policy pn_select on public.progress_notes for select to authenticated
  using (organisation_id in (select private.managed_org_ids()) or employee_id in (select private.my_employee_ids()));
create policy pna_select on public.progress_note_amendments for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or note_id in (select n.id from public.progress_notes n where n.employee_id in (select private.my_employee_ids())));
create policy pnact_select on public.progress_note_activity for select to authenticated
  using (organisation_id in (select private.managed_org_ids())
         or note_id in (select n.id from public.progress_notes n where n.employee_id in (select private.my_employee_ids())));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Keep only active section codes with text values (trimmed, max 4000 chars); drop empty ones.
create or replace function private.clean_note_content(p_org uuid, p jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.code, left(btrim(p ->> s.code), 4000)), '{}'::jsonb)
  from public.progress_note_sections s
  where s.organisation_id = p_org and s.active
    and jsonb_typeof(p -> s.code) = 'string' and btrim(p ->> s.code) <> '';
$$;

-- Labels of required sections that are empty for this note's shift.
create or replace function private.missing_note_sections(p_note public.progress_notes)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s.label order by s.position), '{}')
  from public.progress_note_sections s
  join public.shifts sh on sh.id = p_note.shift_id
  where s.organisation_id = p_note.organisation_id and s.active
    and (s.required or sh.support_type_id = any (s.required_support_type_ids))
    and coalesce(btrim(p_note.content ->> s.code), '') = '';
$$;

create or replace function private.note_activity(p_note public.progress_notes, p_action text, p_comment text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.progress_note_activity (organisation_id, note_id, action, comment, actor_user_id)
  values (p_note.organisation_id, p_note.id, p_action, nullif(btrim(p_comment), ''), (select auth.uid()));
$$;

-- ---------------------------------------------------------------------------
-- Worker: create or update a draft (or a returned note).
-- ---------------------------------------------------------------------------
create or replace function public.save_progress_note(p_assignment uuid, p_participant uuid, p_content jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  n public.progress_notes;
  v_content jsonb;
begin
  a := private.my_assignment_for_update(p_assignment);
  if a.status not in ('assigned', 'accepted') then
    raise exception 'Only confirmed workers can write notes for this shift' using errcode = 'P0001';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled', 'draft') then raise exception 'This shift is %', s.status using errcode = 'P0001'; end if;
  if now() < s.starts_at - interval '15 minutes' then
    raise exception 'Notes can be written once the shift has started' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.shift_participants where shift_id = s.id and participant_id = p_participant) then
    raise exception 'This participant is not on the shift' using errcode = 'P0002';
  end if;
  v_content := private.clean_note_content(s.organisation_id, coalesce(p_content, '{}'::jsonb));

  select * into n from public.progress_notes where assignment_id = a.id and participant_id = p_participant for update;
  if not found then
    insert into public.progress_notes (organisation_id, shift_id, participant_id, assignment_id, employee_id, content)
    values (s.organisation_id, s.id, p_participant, a.id, a.employee_id, v_content)
    returning * into n;
    return n.id;
  end if;
  if n.status in ('submitted', 'approved') then
    raise exception 'This note has been submitted. Add an amendment instead' using errcode = 'P0001';
  end if;
  update public.progress_notes set content = v_content where id = n.id;
  return n.id;
end $$;

create or replace function public.submit_progress_note(p_note uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.progress_notes; v_missing text[]; v_was text;
begin
  select * into n from public.progress_notes where id = p_note and employee_id in (select private.my_employee_ids()) for update;
  if not found then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status not in ('draft', 'returned') then raise exception 'This note has already been submitted' using errcode = 'P0001'; end if;
  v_missing := private.missing_note_sections(n);
  if array_length(v_missing, 1) > 0 then
    raise exception 'Complete the required sections: %', array_to_string(v_missing, ', ') using errcode = '22023';
  end if;
  v_was := n.status;
  update public.progress_notes set status = 'submitted', submitted_at = now() where id = n.id returning * into n;
  perform private.note_activity(n, case when v_was = 'returned' then 'resubmitted' else 'submitted' end);
  perform private.log_shift_event(n.organisation_id, n.shift_id, 'note_submitted', n.employee_id);
  perform private.notify_shift_managers(n.shift_id, 'note_submitted', 'Progress note submitted', private.shift_label(n.shift_id));
end $$;

create or replace function public.return_progress_note(p_note uuid, p_comment text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.progress_notes;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found or not private.can_manage(n.organisation_id) then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status <> 'submitted' then raise exception 'Only submitted notes can be returned' using errcode = 'P0001'; end if;
  if coalesce(char_length(btrim(p_comment)), 0) < 5 then
    raise exception 'Say what needs clarifying (at least 5 characters)' using errcode = '22023';
  end if;
  update public.progress_notes
     set status = 'returned', reviewed_by = (select auth.uid()), reviewed_at = now(), review_comment = btrim(p_comment)
   where id = n.id returning * into n;
  perform private.note_activity(n, 'returned', p_comment);
  perform private.log_shift_event(n.organisation_id, n.shift_id, 'note_returned', n.employee_id);
  perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_returned',
    'Progress note returned for clarification', private.shift_label(n.shift_id), 'progress_note', n.id);
end $$;

create or replace function public.approve_progress_note(p_note uuid, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.progress_notes;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found or not private.can_manage(n.organisation_id) then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status <> 'submitted' then raise exception 'Only submitted notes can be approved' using errcode = 'P0001'; end if;
  update public.progress_notes
     set status = 'approved', approved_at = now(), reviewed_by = (select auth.uid()), reviewed_at = now(),
         review_comment = coalesce(nullif(btrim(p_comment), ''), review_comment)
   where id = n.id returning * into n;
  perform private.note_activity(n, 'approved', p_comment);
  perform private.log_shift_event(n.organisation_id, n.shift_id, 'note_approved', n.employee_id);
  perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_approved',
    'Progress note approved', private.shift_label(n.shift_id), 'progress_note', n.id);
end $$;

-- Change a submitted/approved note. The previous text is kept.
create or replace function public.amend_progress_note(p_note uuid, p_content jsonb, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.progress_notes; v_content jsonb; v_author boolean;
begin
  select * into n from public.progress_notes where id = p_note for update;
  if not found then raise exception 'Note not found' using errcode = 'P0002'; end if;
  v_author := n.employee_id in (select private.my_employee_ids());
  if not (v_author or private.can_manage(n.organisation_id)) then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.status not in ('submitted', 'approved') then
    raise exception 'Edit the draft directly; amendments are for submitted notes' using errcode = 'P0001';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason for the amendment (at least 5 characters)' using errcode = '22023';
  end if;
  v_content := private.clean_note_content(n.organisation_id, coalesce(p_content, '{}'::jsonb));
  if v_content = n.content then raise exception 'Nothing has changed' using errcode = '22023'; end if;

  insert into public.progress_note_amendments (organisation_id, note_id, from_version, previous_content, new_content, reason, amended_by)
  values (n.organisation_id, n.id, n.version, n.content, v_content, btrim(p_reason), (select auth.uid()));
  perform set_config('app.note_amendment', 'on', true);
  update public.progress_notes set content = v_content, version = version + 1 where id = n.id returning * into n;
  perform set_config('app.note_amendment', '', true);
  if array_length(private.missing_note_sections(n), 1) > 0 then
    raise exception 'An amendment can''t remove a required section' using errcode = '22023';
  end if;
  perform private.note_activity(n, 'amended', p_reason);
  if v_author then
    perform private.notify_shift_managers(n.shift_id, 'note_amended', 'Progress note amended', private.shift_label(n.shift_id));
  else
    perform private.notify(n.organisation_id, (select user_id from public.employees where id = n.employee_id), 'note_amended',
      'Your progress note was amended', private.shift_label(n.shift_id) || ' · ' || btrim(p_reason), 'progress_note', n.id);
  end if;
end $$;

create or replace function public.set_note_settings(p_org uuid, p_require_approval boolean, p_ai_assistant boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin(p_org) then raise exception 'Only administrators can change this' using errcode = '42501'; end if;
  update public.organisations
     set notes_require_approval = coalesce(p_require_approval, notes_require_approval),
         ai_note_assistant_enabled = coalesce(p_ai_assistant, ai_note_assistant_enabled)
   where id = p_org;
end $$;

revoke all on function public.save_progress_note(uuid, uuid, jsonb) from public, anon;
revoke all on function public.submit_progress_note(uuid) from public, anon;
revoke all on function public.return_progress_note(uuid, text) from public, anon;
revoke all on function public.approve_progress_note(uuid, text) from public, anon;
revoke all on function public.amend_progress_note(uuid, jsonb, text) from public, anon;
revoke all on function public.set_note_settings(uuid, boolean, boolean) from public, anon;
grant execute on function public.save_progress_note(uuid, uuid, jsonb) to authenticated;
grant execute on function public.submit_progress_note(uuid) to authenticated;
grant execute on function public.return_progress_note(uuid, text) to authenticated;
grant execute on function public.approve_progress_note(uuid, text) to authenticated;
grant execute on function public.amend_progress_note(uuid, jsonb, text) to authenticated;
grant execute on function public.set_note_settings(uuid, boolean, boolean) to authenticated;
revoke all on function private.seed_note_sections(uuid) from public;
revoke all on function private.clean_note_content(uuid, jsonb) from public;
revoke all on function private.missing_note_sections(public.progress_notes) from public;
revoke all on function private.note_activity(public.progress_notes, text, text) from public;
