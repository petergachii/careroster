-- =============================================================================
-- 1.3.0 — Rostering alerts: worker "can't attend", vacancies, recipients,
-- acknowledgement and escalation (in-app). Push delivery is a later release.
--
-- Approved 14 Dec 2026 (proposal "Rostering alerts and shift replacement"):
--   * A worker can report they can't attend an assigned or accepted shift up to
--     its start, with a reason. The assignment is kept, marked `withdrawn`.
--   * That opens a vacancy (one per shift and source assignment) and alerts the
--     organisation's rostering recipients tier by tier: primary, secondary,
--     backup, management. Each tier is alerted once; escalation stops when
--     someone acknowledges, the shift is filled or cancelled, or the vacancy is
--     closed with a reason. Unacknowledged critical vacancies repeat to
--     management every repeat interval.
--   * Priority: critical when the shift starts within the critical window
--     (default 24 h), otherwise high; it only ever rises.
--   * Recipients are configured per organisation (optionally per house) with
--     "settings.manage"; they must hold "shifts.allocate" ("shifts.view_all"
--     is enough for management). Permission and location scope are checked
--     again at every send. With no recipients configured, everyone with
--     "shifts.allocate" at the shift's house is alerted.
--   * Admin cancellations also alert the rostering team; workers' cancellation
--     notices are high priority.
--   * Notifications gain priority, acknowledgement, a vacancy link and a
--     per-recipient de-duplication key. Timeline events are append-only.
-- Additive only.
-- =============================================================================

-- 1. Types --------------------------------------------------------------------
create type public.notification_priority as enum ('low', 'normal', 'high', 'critical');
create type public.rostering_tier as enum ('primary', 'secondary', 'backup', 'management');
create type public.vacancy_status as enum ('open', 'acknowledged', 'resolved', 'closed');

-- 2. Columns on existing tables -------------------------------------------------
alter table public.shift_assignments
  add column withdrawn_at     timestamptz,
  add column withdrawn_reason text check (withdrawn_reason is null or char_length(withdrawn_reason) <= 500),
  add column withdrawn_by     uuid references auth.users(id) on delete set null;

alter table public.notifications
  add column priority        public.notification_priority not null default 'normal',
  add column acknowledged_at timestamptz,
  add column vacancy_id      uuid,
  add column dedupe_key      text;
create unique index notifications_dedupe_idx on public.notifications (recipient_user_id, dedupe_key) where dedupe_key is not null;
create index notifications_vacancy_idx on public.notifications (vacancy_id) where vacancy_id is not null;

-- The shift timeline records withdrawals too.
alter table public.shift_events drop constraint shift_events_event_check;
alter table public.shift_events add constraint shift_events_event_check check (event in (
  'created', 'published', 'edited', 'rescheduled', 'cancelled', 'offered', 'assigned', 'accepted', 'declined',
  'allocation_removed', 'clocked_in', 'clocked_out', 'started', 'completed', 'attendance_corrected',
  'exception_recorded', 'note_submitted', 'note_returned', 'note_approved', 'handover_created',
  'timesheet_approved', 'clock_out_note_exception_approved', 'withdrawn'));

create or replace function private.shift_timeline_on_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  v_event := case new.status
    when 'offered' then 'offered' when 'assigned' then 'assigned' when 'accepted' then 'accepted'
    when 'declined' then 'declined' when 'cancelled' then 'allocation_removed' when 'withdrawn' then 'withdrawn' end;
  perform private.log_shift_event(new.organisation_id, new.shift_id, v_event, new.employee_id,
    case when new.status = 'declined' and new.decline_reason is not null then jsonb_build_object('reason', new.decline_reason)
         when new.status = 'withdrawn' and new.withdrawn_reason is not null then jsonb_build_object('reason', new.withdrawn_reason)
         when new.override_reason is not null and tg_op = 'INSERT' then jsonb_build_object('override_reason', new.override_reason) end);
  return new;
end $$;

-- Workers' cancellation notices are high priority, whichever function sends them.
create or replace function private.notification_default_priority()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.priority = 'normal' and new.type = 'shift_cancelled' then
    new.priority := 'high';
  end if;
  return new;
end $$;
create trigger notification_default_priority before insert on public.notifications
  for each row execute function private.notification_default_priority();

-- 3. Settings and recipients ------------------------------------------------------
create table public.rostering_alert_settings (
  organisation_id            uuid primary key references public.organisations(id) on delete cascade,
  critical_window_hours      smallint not null default 24 check (critical_window_hours between 1 and 72),
  critical_response_minutes  smallint not null default 10 check (critical_response_minutes between 2 and 60),
  high_response_minutes      smallint not null default 30 check (high_response_minutes between 5 and 240),
  management_repeat_minutes  smallint not null default 30 check (management_repeat_minutes between 10 and 240),
  phone_threshold_hours      smallint not null default 2  check (phone_threshold_hours between 0 and 24),
  rostering_phone            text check (rostering_phone is null or char_length(rostering_phone) between 6 and 20),
  updated_at                 timestamptz not null default now(),
  updated_by                 uuid references auth.users(id) on delete set null
);
alter table public.rostering_alert_settings enable row level security;
create policy ras_select on public.rostering_alert_settings for select to authenticated using (private.is_member(organisation_id));
revoke all on table public.rostering_alert_settings from anon;
revoke insert, update, delete, truncate, references, trigger on table public.rostering_alert_settings from authenticated;
grant select on table public.rostering_alert_settings to authenticated;

create table public.rostering_recipients (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references public.organisations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  tier             public.rostering_tier not null,
  location_id      uuid references public.service_locations(id) on delete cascade,  -- null = whole organisation
  position         smallint not null default 0,
  created_at       timestamptz not null default now(),
  created_by       uuid references auth.users(id) on delete set null
);
create unique index rostering_recipients_unique on public.rostering_recipients
  (organisation_id, user_id, tier, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index rostering_recipients_org_idx on public.rostering_recipients (organisation_id, tier);
alter table public.rostering_recipients enable row level security;
create policy rr_select on public.rostering_recipients for select to authenticated
  using (private.has_permission(organisation_id, 'settings.manage') or private.has_permission_unscoped(organisation_id, 'shifts.allocate'));
revoke all on table public.rostering_recipients from anon;
revoke insert, update, delete, truncate, references, trigger on table public.rostering_recipients from authenticated;
grant select on table public.rostering_recipients to authenticated;

-- 4. Vacancies and their timeline --------------------------------------------------
create table public.shift_vacancies (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null references public.organisations(id) on delete cascade,
  shift_id              uuid not null references public.shifts(id) on delete cascade,
  source_assignment_id  uuid references public.shift_assignments(id) on delete set null,
  employee_id           uuid,          -- who withdrew or was removed (no FK: history survives removal)
  cause                 text not null check (cause in ('worker_withdrew', 'removed_by_coordinator')),
  reason                text,
  priority              public.notification_priority not null check (priority in ('high', 'critical')),
  status                public.vacancy_status not null default 'open',
  current_tier          smallint not null default 0,
  repeats               smallint not null default 0,
  next_escalation_at    timestamptz,
  acknowledged_by       uuid references auth.users(id) on delete set null,
  acknowledged_at       timestamptz,
  resolution            text check (resolution in ('filled', 'shift_cancelled', 'closed_by_coordinator')),
  resolution_reason     text,
  resolved_by           uuid references auth.users(id) on delete set null,
  resolved_at           timestamptz,
  reminder_sent_at      timestamptz,
  opened_by             uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now()
);
create unique index shift_vacancies_one_open on public.shift_vacancies
  (shift_id, coalesce(source_assignment_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status in ('open', 'acknowledged');
create index shift_vacancies_due_idx on public.shift_vacancies (next_escalation_at) where status = 'open';
create index shift_vacancies_org_idx on public.shift_vacancies (organisation_id, status, created_at desc);
alter table public.notifications
  add constraint notifications_vacancy_fk foreign key (vacancy_id) references public.shift_vacancies(id) on delete set null;
alter table public.shift_vacancies enable row level security;
create policy sv_select on public.shift_vacancies for select to authenticated
  using (private.has_permission_at(organisation_id, 'shifts.allocate', private.shift_location(shift_id))
         or private.has_permission_at(organisation_id, 'shifts.view_all', private.shift_location(shift_id)));
revoke all on table public.shift_vacancies from anon;
revoke insert, update, delete, truncate, references, trigger on table public.shift_vacancies from authenticated;
grant select on table public.shift_vacancies to authenticated;

create table public.vacancy_events (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  vacancy_id       uuid not null references public.shift_vacancies(id) on delete cascade,
  kind             text not null check (kind in ('opened', 'notified', 'escalated', 'repeated', 'priority_raised',
                                                 'acknowledged', 'reminder', 'resolved', 'closed')),
  tier             smallint,
  recipients       smallint,
  actor_user_id    uuid,
  detail           jsonb,
  created_at       timestamptz not null default now()
);
create index vacancy_events_vacancy_idx on public.vacancy_events (vacancy_id, id);
alter table public.vacancy_events enable row level security;
create policy ve_select on public.vacancy_events for select to authenticated
  using (exists (select 1 from public.shift_vacancies v where v.id = vacancy_id));
revoke all on table public.vacancy_events from anon;
revoke insert, update, delete, truncate, references, trigger on table public.vacancy_events from authenticated;
grant select on table public.vacancy_events to authenticated;
-- Append-only, like the audit log (a vacancy's own deletion still cascades: row trigger only on UPDATE).
create trigger vacancy_events_no_update before update on public.vacancy_events
  for each row execute function private.audit_evidence_immutable();
create trigger vacancy_events_no_truncate before truncate on public.vacancy_events
  for each statement execute function private.audit_evidence_immutable();

create trigger audit after insert or update or delete on public.shift_vacancies for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.rostering_recipients for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.rostering_alert_settings for each row execute function private.audit_row();

-- 5. Helpers ---------------------------------------------------------------------
-- Does a given member (not necessarily the caller) hold a permission at a location?
create or replace function private.member_has_permission_at(p_org uuid, p_user uuid, p_key text, p_location uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.organisation_memberships m
    join public.roles r on r.id = m.role_id and r.organisation_id = m.organisation_id and r.active
    join public.role_permissions rp on rp.role_id = r.id and rp.permission_key = p_key
    where m.organisation_id = p_org and m.user_id = p_user and m.status = 'active'
      and (m.scope_all or not private.is_scoped_permission(p_key)
           or (p_location is not null and exists (select 1 from public.membership_locations ml
                                                    where ml.membership_id = m.id and ml.location_id = p_location))))
$$;

create or replace function private.alert_settings(p_org uuid)
returns public.rostering_alert_settings language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s from public.rostering_alert_settings s where s.organisation_id = p_org),
    row(p_org, 24, 10, 30, 30, 2, null, now(), null)::public.rostering_alert_settings)
$$;

-- Who to alert for a vacancy at a tier (1 primary … 4 management). A house's own
-- recipients for that tier replace the organisation-wide ones. Re-checks
-- membership, permission and location scope every time.
create or replace function private.tier_recipients(p_vacancy uuid, p_tier smallint)
returns setof uuid language sql stable security definer set search_path = '' as $$
  with v as (
    select v.organisation_id org, s.service_location_id loc,
           (array['primary','secondary','backup','management'])[p_tier]::public.rostering_tier tier
    from public.shift_vacancies v join public.shifts s on s.id = v.shift_id where v.id = p_vacancy
  ), configured as (
    select r.user_id, r.location_id from public.rostering_recipients r, v
    where r.organisation_id = v.org and r.tier = v.tier and (r.location_id is null or r.location_id = v.loc)
  ), chosen as (
    select c.user_id from configured c, v
    where c.location_id = v.loc or not exists (select 1 from configured c2 where c2.location_id = v.loc)
  )
  select distinct c.user_id from chosen c, v
  where private.member_has_permission_at(v.org, c.user_id, 'shifts.allocate', v.loc)
     or (v.tier = 'management' and private.member_has_permission_at(v.org, c.user_id, 'shifts.view_all', v.loc))
$$;

-- Everyone with shifts.allocate at the shift's location (the fallback).
create or replace function private.allocators_at(p_org uuid, p_location uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct m.user_id from public.organisation_memberships m
  where m.organisation_id = p_org and m.status = 'active'
    and private.member_has_permission_at(p_org, m.user_id, 'shifts.allocate', p_location)
$$;

-- One alert notification; returns true if it was new (dedupe per recipient).
create or replace function private.notify_alert(p_org uuid, p_user uuid, p_type public.notification_type, p_title text,
                                                p_body text, p_shift uuid, p_vacancy uuid,
                                                p_priority public.notification_priority, p_dedupe text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_user is null or p_user = (select auth.uid())
     or not exists (select 1 from public.organisation_memberships m
                    where m.organisation_id = p_org and m.user_id = p_user and m.status = 'active') then
    return false;
  end if;
  insert into public.notifications (organisation_id, recipient_user_id, type, title, body, entity_type, entity_id,
                                    priority, vacancy_id, dedupe_key)
  values (p_org, p_user, p_type, p_title, p_body, 'shift', p_shift, p_priority, p_vacancy, p_dedupe)
  on conflict (recipient_user_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- "Mon 15 Dec, 07:00–15:00 · Elm House · starts in 3 h 20 min" (no participant names).
create or replace function private.vacancy_label(p_vacancy uuid)
returns text language sql stable security definer set search_path = '' as $$
  select to_char(s.starts_at at time zone o.timezone, 'Dy DD Mon, HH24:MI') || '–' ||
         to_char(s.ends_at at time zone o.timezone, 'HH24:MI') ||
         coalesce(' · ' || l.name, ' · ' || nullif(s.location_name, ''), '') ||
         case when s.starts_at > now() then ' · starts in ' ||
           case when s.starts_at - now() >= interval '1 day' then extract(day from s.starts_at - now())::int || ' d '
                else '' end ||
           extract(hour from s.starts_at - now())::int || ' h ' || extract(minute from s.starts_at - now())::int || ' min'
         else ' · already started' end
  from public.shift_vacancies v
  join public.shifts s on s.id = v.shift_id
  join public.organisations o on o.id = s.organisation_id
  left join public.service_locations l on l.id = s.service_location_id
  where v.id = p_vacancy
$$;

-- Alert body: time, house, who and why. Never participant names.
create or replace function private.vacancy_body(p_vacancy uuid)
returns text language sql stable security definer set search_path = '' as $$
  select private.vacancy_label(v.id) ||
         coalesce(' · ' || e.first_name || ' ' || e.last_name ||
                  case when v.cause = 'worker_withdrew' then ' can''t attend' else ' was removed' end, '') ||
         coalesce(' · Reason: ' || v.reason, '')
  from public.shift_vacancies v left join public.employees e on e.id = v.employee_id
  where v.id = p_vacancy
$$;

create or replace function private.response_window(p_org uuid, p_priority public.notification_priority)
returns interval language sql stable security definer set search_path = '' as $$
  select make_interval(mins => case when p_priority = 'critical' then s.critical_response_minutes else s.high_response_minutes end)
  from private.alert_settings(p_org) s
$$;

-- Alert one tier (once per vacancy and tier). Returns how many were alerted.
create or replace function private.alert_tier(p_vacancy uuid, p_tier smallint, p_kind text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v public.shift_vacancies;
  n int := 0;
  u uuid;
  v_body text;
begin
  select * into v from public.shift_vacancies where id = p_vacancy;
  v_body := private.vacancy_body(p_vacancy);
  for u in select * from private.tier_recipients(p_vacancy, p_tier) loop
    if private.notify_alert(v.organisation_id, u,
         case when p_kind = 'opened' then 'vacancy_opened'::public.notification_type else 'vacancy_escalated' end,
         case when v.priority = 'critical' then 'Urgent: shift needs cover' else 'Shift needs cover' end ||
           case when p_kind <> 'opened' then ' (escalated)' else '' end,
         v_body,
         v.shift_id, v.id, v.priority, 'vacancy:' || v.id || ':tier:' || p_tier || ':' || v.repeats) then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Find the next tier with anyone to alert; alert them and schedule the next step.
create or replace function private.escalate_one(p_vacancy uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.shift_vacancies;
  t smallint;
  n int := 0;
  st public.rostering_alert_settings;
  u uuid;
begin
  select * into v from public.shift_vacancies where id = p_vacancy for update;
  if v.status <> 'open' then return; end if;
  st := private.alert_settings(v.organisation_id);
  t := v.current_tier;
  while n = 0 and t < 4 loop
    t := t + 1;
    n := private.alert_tier(v.id, t, case when v.current_tier = 0 then 'opened' else 'escalated' end);
  end loop;

  if n > 0 then
    update public.shift_vacancies set current_tier = t,
           next_escalation_at = case when t < 4 or priority = 'critical' then now() + private.response_window(organisation_id, priority) end
     where id = v.id;
    insert into public.vacancy_events (organisation_id, vacancy_id, kind, tier, recipients)
    values (v.organisation_id, v.id, case when v.current_tier = 0 then 'notified' else 'escalated' end, t, n);
  elsif v.current_tier = 0 then
    -- Nobody configured at any tier: alert everyone who can allocate at that house.
    for u in select * from private.allocators_at(v.organisation_id, (select service_location_id from public.shifts where id = v.shift_id)) loop
      if private.notify_alert(v.organisation_id, u, 'vacancy_opened',
           case when v.priority = 'critical' then 'Urgent: shift needs cover' else 'Shift needs cover' end,
           private.vacancy_body(v.id),
           v.shift_id, v.id, v.priority, 'vacancy:' || v.id || ':fallback') then
        n := n + 1;
      end if;
    end loop;
    update public.shift_vacancies set current_tier = 4,
           next_escalation_at = case when priority = 'critical' then now() + make_interval(mins => st.management_repeat_minutes) end
     where id = v.id;
    insert into public.vacancy_events (organisation_id, vacancy_id, kind, tier, recipients, detail)
    values (v.organisation_id, v.id, 'notified', 0, n, '{"fallback":"allocators"}');
  elsif v.priority = 'critical' then
    -- Past management: repeat to the last tier that had anyone, every repeat interval.
    update public.shift_vacancies set repeats = repeats + 1 where id = v.id;
    n := private.alert_tier(v.id, v.current_tier, 'escalated');
    update public.shift_vacancies set next_escalation_at = now() + make_interval(mins => st.management_repeat_minutes) where id = v.id;
    insert into public.vacancy_events (organisation_id, vacancy_id, kind, tier, recipients)
    values (v.organisation_id, v.id, 'repeated', v.current_tier, n);
  else
    update public.shift_vacancies set next_escalation_at = null where id = v.id;
  end if;
end $$;

-- Open (or return the existing) vacancy for a shift and source assignment.
create or replace function private.open_vacancy(p_shift uuid, p_assignment uuid, p_cause text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  a public.shift_assignments;
  v_id uuid;
  st public.rostering_alert_settings;
begin
  select * into s from public.shifts where id = p_shift;
  select * into a from public.shift_assignments where id = p_assignment;
  select id into v_id from public.shift_vacancies
   where shift_id = p_shift and source_assignment_id is not distinct from p_assignment and status in ('open', 'acknowledged');
  if v_id is not null then return v_id; end if;
  st := private.alert_settings(s.organisation_id);
  insert into public.shift_vacancies (organisation_id, shift_id, source_assignment_id, employee_id, cause, reason, priority, opened_by)
  values (s.organisation_id, s.id, p_assignment, a.employee_id, p_cause, nullif(btrim(coalesce(p_reason, '')), ''),
          (case when s.starts_at <= now() + make_interval(hours => st.critical_window_hours) then 'critical' else 'high' end)::public.notification_priority,
          (select auth.uid()))
  returning id into v_id;
  insert into public.vacancy_events (organisation_id, vacancy_id, kind, actor_user_id, detail)
  values (s.organisation_id, v_id, 'opened', (select auth.uid()), jsonb_build_object('cause', p_cause));
  perform private.escalate_one(v_id);
  return v_id;
end $$;

-- Tell everyone who was alerted that the vacancy is over.
create or replace function private.finish_vacancy(p_vacancy uuid, p_status public.vacancy_status, p_resolution text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.shift_vacancies; u uuid;
begin
  select * into v from public.shift_vacancies where id = p_vacancy for update;
  if v.status not in ('open', 'acknowledged') then return; end if;
  update public.shift_vacancies set status = p_status, resolution = p_resolution, resolution_reason = p_reason,
         resolved_by = (select auth.uid()), resolved_at = now(), next_escalation_at = null
   where id = v.id;
  insert into public.vacancy_events (organisation_id, vacancy_id, kind, actor_user_id, detail)
  values (v.organisation_id, v.id, case when p_status = 'closed' then 'closed' else 'resolved' end, (select auth.uid()),
          jsonb_build_object('resolution', p_resolution, 'reason', p_reason));
  for u in select distinct recipient_user_id from public.notifications where vacancy_id = v.id and type <> 'vacancy_resolved' loop
    perform private.notify_alert(v.organisation_id, u, 'vacancy_resolved',
      case p_resolution when 'filled' then 'Cover found' when 'shift_cancelled' then 'Shift cancelled: no cover needed'
                        else 'Cover request closed' end,
      private.vacancy_label(v.id) || coalesce(' · ' || p_reason, ''), v.shift_id, v.id, 'normal', 'vacancy:' || v.id || ':done');
  end loop;
end $$;

-- 6. Worker: "I can't attend" ------------------------------------------------------
create or replace function public.report_cannot_attend(p_assignment uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.shift_assignments;
  s public.shifts;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_vacancy uuid;
  st public.rostering_alert_settings;
  v_phone text;
begin
  select sa.* into a from public.shift_assignments sa
  join public.employees e on e.id = sa.employee_id
  where sa.id = p_assignment and e.user_id = (select auth.uid()) and private.is_member(sa.organisation_id)
  for update of sa;
  if not found then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if a.status = 'offered' then
    raise exception 'Decline the offer instead' using errcode = 'P0001';
  end if;
  if a.status not in ('assigned', 'accepted') then
    raise exception 'You''re no longer rostered on this shift' using errcode = 'P0001';
  end if;
  select * into s from public.shifts where id = a.shift_id;
  if s.status in ('cancelled', 'completed', 'in_progress') or s.starts_at <= now() then
    raise exception 'This shift has already started or ended. Phone your coordinator.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.shift_attendance t where t.assignment_id = a.id and t.clock_in_at is not null) then
    raise exception 'You''ve already clocked in. Phone your coordinator.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(v_reason, '')) < 3 then
    raise exception 'Say briefly why you can''t attend' using errcode = '22023';
  end if;

  perform set_config('app.audit_reason', 'Worker can''t attend: ' || left(v_reason, 400), true);
  update public.shift_assignments set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = left(v_reason, 500),
         withdrawn_by = (select auth.uid())
   where id = a.id;
  v_vacancy := private.open_vacancy(s.id, a.id, 'worker_withdrew', left(v_reason, 500));

  st := private.alert_settings(s.organisation_id);
  select coalesce(st.rostering_phone, o.phone) into v_phone from public.organisations o where o.id = s.organisation_id;
  return jsonb_build_object('vacancy_id', v_vacancy,
    'phone_now', s.starts_at <= now() + make_interval(hours => st.phone_threshold_hours),
    'phone', v_phone);
end $$;

-- 7. Coordinator actions ---------------------------------------------------------
create or replace function public.acknowledge_vacancy(p_vacancy uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.shift_vacancies; loc uuid;
begin
  select * into v from public.shift_vacancies where id = p_vacancy for update;
  loc := private.shift_location(v.shift_id);
  if v.id is null or not (private.has_permission_at(v.organisation_id, 'shifts.allocate', loc)
                          or (private.has_permission_at(v.organisation_id, 'shifts.view_all', loc)
                              and exists (select 1 from public.notifications n where n.vacancy_id = v.id
                                          and n.recipient_user_id = (select auth.uid())))) then
    raise exception 'Vacancy not found' using errcode = 'P0002';
  end if;
  update public.notifications set acknowledged_at = coalesce(acknowledged_at, now()), read_at = coalesce(read_at, now())
   where vacancy_id = v.id and recipient_user_id = (select auth.uid());
  if v.status <> 'open' then return; end if;   -- already acknowledged, resolved or closed: nothing more to do
  update public.shift_vacancies set status = 'acknowledged', acknowledged_by = (select auth.uid()), acknowledged_at = now(),
         next_escalation_at = null
   where id = v.id;
  insert into public.vacancy_events (organisation_id, vacancy_id, kind, actor_user_id)
  values (v.organisation_id, v.id, 'acknowledged', (select auth.uid()));
end $$;

create or replace function public.close_vacancy(p_vacancy uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.shift_vacancies;
begin
  select * into v from public.shift_vacancies where id = p_vacancy;
  if v.id is null or not private.has_permission_at(v.organisation_id, 'shifts.allocate', private.shift_location(v.shift_id)) then
    raise exception 'Vacancy not found' using errcode = 'P0002';
  end if;
  if v.status not in ('open', 'acknowledged') then
    raise exception 'This vacancy is already %', v.status using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', left(btrim(p_reason), 500), true);
  perform private.finish_vacancy(v.id, 'closed', 'closed_by_coordinator', left(btrim(p_reason), 500));
end $$;

create or replace function public.my_vacancy_alerts(p_org uuid)
returns table (vacancy_id uuid, shift_id uuid, title text, starts_at timestamptz, ends_at timestamptz, location text,
               cause text, worker text, reason text, priority public.notification_priority, status public.vacancy_status,
               acknowledged_by text, acknowledged_at timestamptz, current_tier smallint, created_at timestamptz,
               i_acknowledged boolean)
language sql stable security definer set search_path = '' as $$
  select v.id, s.id, s.title, s.starts_at, s.ends_at, coalesce(l.name, s.location_name),
         v.cause, e.first_name || ' ' || e.last_name, v.reason, v.priority, v.status,
         p.full_name, v.acknowledged_at, v.current_tier, v.created_at,
         exists (select 1 from public.notifications n where n.vacancy_id = v.id and n.recipient_user_id = (select auth.uid())
                 and n.acknowledged_at is not null)
  from public.shift_vacancies v
  join public.shifts s on s.id = v.shift_id
  left join public.service_locations l on l.id = s.service_location_id
  left join public.employees e on e.id = v.employee_id
  left join public.user_profiles p on p.id = v.acknowledged_by
  where v.organisation_id = p_org and v.status in ('open', 'acknowledged')
    and (private.has_permission_at(p_org, 'shifts.allocate', s.service_location_id)
         or private.has_permission_at(p_org, 'shifts.view_all', s.service_location_id))
  order by (v.priority = 'critical') desc, (v.status = 'open') desc, s.starts_at
$$;

create or replace function public.set_rostering_recipients(p_org uuid, p_recipients jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_user uuid; v_tier public.rostering_tier; v_loc uuid;
begin
  if not private.has_permission(p_org, 'settings.manage') then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_recipients, '[]')) <> 'array' or jsonb_array_length(coalesce(p_recipients, '[]')) > 100 then
    raise exception 'Invalid recipients' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_recipients, '[]')) loop
    v_user := (r ->> 'user_id')::uuid;
    v_tier := (r ->> 'tier')::public.rostering_tier;
    v_loc := nullif(r ->> 'location_id', '')::uuid;
    if v_loc is not null and not exists (select 1 from public.service_locations where id = v_loc and organisation_id = p_org) then
      raise exception 'House not found' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.organisation_memberships m where m.organisation_id = p_org and m.user_id = v_user and m.status = 'active') then
      raise exception 'Recipients must be active members' using errcode = '22023';
    end if;
    if not (private.member_has_permission_at(p_org, v_user, 'shifts.allocate', v_loc)
            or exists (select 1 from public.membership_locations ml join public.organisation_memberships m on m.id = ml.membership_id
                        where m.organisation_id = p_org and m.user_id = v_user and v_loc is null
                          and private.member_has_permission_at(p_org, v_user, 'shifts.allocate', ml.location_id))
            or (v_tier = 'management' and private.member_has_permission_at(p_org, v_user, 'shifts.view_all', v_loc))) then
      raise exception 'Each recipient needs the Allocate workers permission (management: View all shifts)' using errcode = '22023';
    end if;
  end loop;
  delete from public.rostering_recipients where organisation_id = p_org;
  insert into public.rostering_recipients (organisation_id, user_id, tier, location_id, position, created_by)
  select p_org, (x.r ->> 'user_id')::uuid, (x.r ->> 'tier')::public.rostering_tier, nullif(x.r ->> 'location_id', '')::uuid,
         (x.ord - 1)::smallint, (select auth.uid())
  from jsonb_array_elements(coalesce(p_recipients, '[]')) with ordinality as x(r, ord)
  on conflict do nothing;
end $$;

create or replace function public.set_rostering_alert_settings(p_org uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'settings.manage') then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  insert into public.rostering_alert_settings (organisation_id, critical_window_hours, critical_response_minutes,
         high_response_minutes, management_repeat_minutes, phone_threshold_hours, rostering_phone, updated_by)
  values (p_org, (p ->> 'critical_window_hours')::smallint, (p ->> 'critical_response_minutes')::smallint,
          (p ->> 'high_response_minutes')::smallint, (p ->> 'management_repeat_minutes')::smallint,
          (p ->> 'phone_threshold_hours')::smallint, nullif(btrim(coalesce(p ->> 'rostering_phone', '')), ''), (select auth.uid()))
  on conflict (organisation_id) do update set
    critical_window_hours = excluded.critical_window_hours, critical_response_minutes = excluded.critical_response_minutes,
    high_response_minutes = excluded.high_response_minutes, management_repeat_minutes = excluded.management_repeat_minutes,
    phone_threshold_hours = excluded.phone_threshold_hours, rostering_phone = excluded.rostering_phone,
    updated_at = now(), updated_by = excluded.updated_by;
exception
  when not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Check the values' using errcode = '22023';
  when check_violation then
    raise exception 'A value is outside its allowed range' using errcode = '22023';
end $$;

create or replace function public.rostering_candidates(p_org uuid)
returns table (user_id uuid, full_name text, role_name text, can_allocate boolean, can_view boolean, all_locations boolean, location_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(nullif(p.full_name, ''), 'Unnamed member'), r.name,
         exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = 'shifts.allocate'),
         exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = 'shifts.view_all'),
         m.scope_all,
         coalesce((select array_agg(ml.location_id) from public.membership_locations ml where ml.membership_id = m.id), '{}')
  from public.organisation_memberships m
  join public.roles r on r.id = m.role_id and r.active
  left join public.user_profiles p on p.id = m.user_id
  where m.organisation_id = p_org and m.status = 'active'
    and private.has_permission(p_org, 'settings.manage')
    and exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key in ('shifts.allocate', 'shifts.view_all'))
  order by 2
$$;

-- 8. Escalation job (every minute) ---------------------------------------------------
create or replace function private.escalate_vacancies()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  st public.rostering_alert_settings;
  u uuid;
begin
  -- Raise priority as shifts get close.
  for r in select v.id, v.organisation_id, v.shift_id, s.starts_at from public.shift_vacancies v join public.shifts s on s.id = v.shift_id
           where v.status in ('open', 'acknowledged') and v.priority = 'high' loop
    st := private.alert_settings(r.organisation_id);
    if r.starts_at <= now() + make_interval(hours => st.critical_window_hours) then
      update public.shift_vacancies set priority = 'critical',
             next_escalation_at = case when status = 'open' then least(coalesce(next_escalation_at, now()), now() + make_interval(mins => st.critical_response_minutes)) end
       where id = r.id;
      insert into public.vacancy_events (organisation_id, vacancy_id, kind) values (r.organisation_id, r.id, 'priority_raised');
      for u in select distinct recipient_user_id from public.notifications where vacancy_id = r.id loop
        perform private.notify_alert(r.organisation_id, u, 'vacancy_escalated', 'Urgent: shift still needs cover',
          private.vacancy_label(r.id), r.shift_id, r.id, 'critical', 'vacancy:' || r.id || ':urgent');
      end loop;
    end if;
  end loop;

  -- Acknowledged but still unfilled close to the start: one reminder.
  for r in select v.id, v.organisation_id, v.shift_id, v.acknowledged_by from public.shift_vacancies v join public.shifts s on s.id = v.shift_id
           where v.status = 'acknowledged' and v.reminder_sent_at is null and s.starts_at <= now() + interval '2 hours' and s.starts_at > now() loop
    update public.shift_vacancies set reminder_sent_at = now() where id = r.id;
    perform private.notify_alert(r.organisation_id, r.acknowledged_by, 'vacancy_escalated', 'Reminder: shift still needs cover',
      private.vacancy_label(r.id), r.shift_id, r.id, 'critical', 'vacancy:' || r.id || ':reminder');
    for u in select * from private.tier_recipients(r.id, 1::smallint) loop
      perform private.notify_alert(r.organisation_id, u, 'vacancy_escalated', 'Reminder: shift still needs cover',
        private.vacancy_label(r.id), r.shift_id, r.id, 'critical', 'vacancy:' || r.id || ':reminder');
    end loop;
    insert into public.vacancy_events (organisation_id, vacancy_id, kind) values (r.organisation_id, r.id, 'reminder');
  end loop;

  -- Due escalations (skip locked: parallel runs never double-process).
  for r in select v.id from public.shift_vacancies v
           where v.status = 'open' and v.next_escalation_at <= now()
           order by v.next_escalation_at for update skip locked loop
    perform private.escalate_one(r.id);
    n := n + 1;
  end loop;

  -- Shifts that have started: stop escalating.
  update public.shift_vacancies v set next_escalation_at = null
   from public.shifts s where s.id = v.shift_id and v.status = 'open' and s.ends_at < now() and v.next_escalation_at is not null;
  return n;
end $$;

do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('careroster-vacancy-escalation', '* * * * *', 'select private.escalate_vacancies()');
  end if;
end $outer$;

-- 9. Existing functions extended ------------------------------------------------------
-- Admin cancellation: as before, plus the rostering team is told.
create or replace function public.cancel_shift(p_shift uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.shifts; u uuid; v_tier1 int := 0;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.has_permission_at(s.organisation_id, 'shifts.manage', s.service_location_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled','completed') then
    raise exception 'Shift is already %', s.status using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_reason,'')), '') is null then
    raise exception 'A cancellation reason is required' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', p_reason, true);
  update public.shifts set status = 'cancelled', cancelled_at = now(), cancelled_reason = p_reason,
                           updated_by = (select auth.uid())
   where id = p_shift;
  update public.shift_assignments set status = 'cancelled'
   where shift_id = p_shift and status in ('offered','assigned','accepted');
  -- Rostering team: configured primary recipients for this house, else everyone who can allocate there.
  for u in select r.user_id from public.rostering_recipients r
           where r.organisation_id = s.organisation_id and r.tier = 'primary'
             and (r.location_id is null or r.location_id = s.service_location_id)
             and private.member_has_permission_at(s.organisation_id, r.user_id, 'shifts.allocate', s.service_location_id) loop
    v_tier1 := v_tier1 + 1;
    perform private.notify_alert(s.organisation_id, u, 'shift_cancelled', 'Shift cancelled',
      private.shift_label(s.id) || ' · ' || p_reason, s.id, null, 'high', 'shift-cancelled:' || s.id);
  end loop;
  if v_tier1 = 0 then
    for u in select * from private.allocators_at(s.organisation_id, s.service_location_id) loop
      perform private.notify_alert(s.organisation_id, u, 'shift_cancelled', 'Shift cancelled',
        private.shift_label(s.id) || ' · ' || p_reason, s.id, null, 'high', 'shift-cancelled:' || s.id);
    end loop;
  end if;
end $$;

-- Coordinator removal: as before, plus a vacancy when it leaves an imminent shift short.
create or replace function public.remove_assignment(p_assignment uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.shift_assignments; s public.shifts; n_live int; st public.rostering_alert_settings;
begin
  select * into a from public.shift_assignments where id = p_assignment for update;
  if not found or not private.has_permission_at(a.organisation_id, 'shifts.allocate', private.shift_location(a.shift_id)) then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if a.status not in ('offered','assigned','accepted') then
    raise exception 'This worker is no longer allocated' using errcode = 'P0001';
  end if;
  perform set_config('app.audit_reason', coalesce(nullif(btrim(p_reason), ''), 'Removed from shift'), true);
  update public.shift_assignments set status = 'cancelled' where id = p_assignment;

  if a.status in ('assigned', 'accepted') then
    select * into s from public.shifts where id = a.shift_id;
    st := private.alert_settings(s.organisation_id);
    select count(*) into n_live from public.shift_assignments where shift_id = s.id and status in ('assigned', 'accepted');
    if s.status not in ('cancelled', 'completed', 'draft') and s.starts_at > now()
       and s.starts_at <= now() + make_interval(hours => st.critical_window_hours) and n_live < s.required_workers then
      perform private.open_vacancy(s.id, a.id, 'removed_by_coordinator', nullif(btrim(coalesce(p_reason, '')), ''));
    end if;
  end if;
end $$;

-- Re-offering someone who withdrew earlier is allowed (circumstances change).
create or replace function public.assign_worker(p_shift uuid, p_employee uuid, p_mode text DEFAULT 'offer'::text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  v_conflicts jsonb;
  v_status public.assignment_status;
  v_id uuid;
  v_reason text := nullif(btrim(coalesce(p_override_reason, '')), '');
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or not private.has_permission_at(s.organisation_id, 'shifts.allocate', s.service_location_id) then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;
  if not private.has_permission_for_employee(s.organisation_id, 'shifts.allocate', p_employee) then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if s.status in ('cancelled','completed') then
    raise exception 'Cannot allocate workers to a % shift', s.status using errcode = 'P0001';
  end if;
  if s.status = 'draft' then
    raise exception 'Publish this shift before allocating workers' using errcode = 'P0001';
  end if;
  if p_mode not in ('offer','assign') then
    raise exception 'Invalid mode' using errcode = '22023';
  end if;

  v_conflicts := public.get_shift_conflicts(p_shift, p_employee);

  if jsonb_array_length(v_conflicts) > 0 then
    if v_reason is null then
      raise exception 'SCHEDULING_CONFLICT' using errcode = 'P0001', detail = v_conflicts::text;
    end if;
    if not private.has_permission_at(s.organisation_id, 'shifts.override_conflicts', s.service_location_id) then
      raise exception 'OVERRIDE_NOT_PERMITTED' using errcode = '42501';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'Override reason is too short' using errcode = '22023';
    end if;
    perform set_config('app.audit_reason', 'Conflict override: ' || v_reason, true);
  else
    v_conflicts := null;
    v_reason := null;
  end if;

  v_status := case when p_mode = 'offer' then 'offered' else 'assigned' end;

  insert into public.shift_assignments as a (
    organisation_id, shift_id, employee_id, status, offered_at, conflicts, override_reason, overridden_by, created_by)
  values (
    s.organisation_id, p_shift, p_employee, v_status,
    case when v_status = 'offered' then now() end,
    v_conflicts, v_reason, case when v_reason is not null then (select auth.uid()) end, (select auth.uid()))
  on conflict (shift_id, employee_id) do update
    set status = excluded.status, offered_at = excluded.offered_at, responded_at = null, decline_reason = null,
        conflicts = excluded.conflicts, override_reason = excluded.override_reason,
        overridden_by = excluded.overridden_by, created_by = excluded.created_by,
        withdrawn_at = null, withdrawn_reason = null, withdrawn_by = null
    where a.status in ('declined','cancelled','withdrawn')
  returning a.id into v_id;

  if v_id is null then
    raise exception 'Worker is already allocated to this shift' using errcode = '23505';
  end if;

  return jsonb_build_object('assignment_id', v_id, 'overridden_conflicts', coalesce(v_conflicts, '[]'::jsonb));
end $function$;

-- Assignment changes: as before, plus withdrawals, the permission-based fallback
-- for accept/decline notices, and resolving a vacancy once the shift is covered.
create or replace function private.on_assignment_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_worker uuid;
  v_label text;
  v_worker_name text;
  s public.shifts;
  n_live int;
  r record;
begin
  select e.user_id, e.first_name || ' ' || e.last_name into v_worker, v_worker_name
  from public.employees e where e.id = new.employee_id;
  v_label := private.shift_label(new.shift_id);
  select * into s from public.shifts where id = new.shift_id;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'offered' then
      perform private.notify(new.organisation_id, v_worker, 'shift_offered', 'New shift offer', v_label, 'shift', new.shift_id);
    elsif new.status = 'assigned' then
      perform private.notify(new.organisation_id, v_worker, 'shift_assigned', 'You have been assigned a shift', v_label, 'shift', new.shift_id);
    elsif new.status in ('accepted','declined') and tg_op = 'UPDATE' then
      -- Tell whoever made the allocation; otherwise everyone who can allocate at that house.
      for r in
        select new.created_by as uid where new.created_by is not null
        union
        select x.uid from private.allocators_at(new.organisation_id, s.service_location_id) x(uid) where new.created_by is null
      loop
        perform private.notify(new.organisation_id, r.uid,
          case when new.status = 'accepted' then 'shift_accepted'::public.notification_type else 'shift_declined' end,
          v_worker_name || case when new.status = 'accepted' then ' accepted a shift' else ' declined a shift' end,
          v_label || coalesce(' · Reason: ' || new.decline_reason, ''), 'shift', new.shift_id);
      end loop;
    elsif new.status = 'cancelled' and tg_op = 'UPDATE' and s.status <> 'cancelled' then
      perform private.notify(new.organisation_id, v_worker, 'shift_changed', 'You have been removed from a shift', v_label, 'shift', new.shift_id);
    end if;
  end if;

  perform private.sync_shift_status(new.shift_id);

  -- Covered again: resolve open vacancies for this shift.
  if new.status in ('assigned', 'accepted') then
    select count(*) into n_live from public.shift_assignments where shift_id = new.shift_id and status in ('assigned', 'accepted');
    if n_live >= s.required_workers then
      for r in select id from public.shift_vacancies where shift_id = new.shift_id and status in ('open', 'acknowledged') loop
        perform private.finish_vacancy(r.id, 'resolved', 'filled', v_worker_name || ' is covering');
      end loop;
    end if;
  end if;
  return new;
end $$;

-- Any route to a cancelled shift resolves its vacancies.
create or replace function private.on_shift_cancel_vacancies()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    for r in select id from public.shift_vacancies where shift_id = new.id and status in ('open', 'acknowledged') loop
      perform private.finish_vacancy(r.id, 'resolved', 'shift_cancelled', new.cancelled_reason);
    end loop;
  end if;
  return new;
end $$;
create trigger on_shift_cancel_vacancies after update of status on public.shifts
  for each row execute function private.on_shift_cancel_vacancies();

-- 10. Changing recipients is a high-impact action (fresh passkey once passkeys apply).
create or replace function private.is_step_up_request(p_path text, p_method text)
returns boolean language sql immutable set search_path = '' as $$
  select p_path in (
      '/rpc/assign_member_role', '/rpc/create_role', '/rpc/update_role', '/rpc/set_role_permissions',
      '/rpc/set_role_active', '/rpc/set_member_scope', '/rpc/create_role_invitation', '/rpc/create_invitation',
      '/rpc/set_invitation_scope', '/rpc/migration_approve', '/rpc/migration_rollback_chunk',
      '/rpc/platform_grant_role', '/rpc/platform_revoke_role', '/rpc/platform_set_organisation_status',
      '/rpc/platform_support_approve', '/rpc/platform_support_assign_role',
      '/rpc/set_passkey_policy', '/rpc/start_passkey_recovery',
      '/rpc/platform_set_passkey_policy', '/rpc/platform_start_passkey_recovery',
      '/rpc/remove_employee', '/rpc/set_rostering_recipients')
      or (p_path = '/organisation_memberships' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
      or (p_path = '/role_permissions' and p_method in ('POST', 'PATCH', 'PUT', 'DELETE'))
$$;

-- 11. Grants ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.report_cannot_attend(uuid, text)', 'public.acknowledge_vacancy(uuid)',
                           'public.close_vacancy(uuid, text)', 'public.my_vacancy_alerts(uuid)',
                           'public.set_rostering_recipients(uuid, jsonb)', 'public.set_rostering_alert_settings(uuid, jsonb)',
                           'public.rostering_candidates(uuid)',
                           'public.cancel_shift(uuid, text)', 'public.remove_assignment(uuid, text)',
                           'public.assign_worker(uuid, uuid, text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- Internal: never callable through the API.
revoke all on function private.alert_tier(uuid, smallint, text) from public, authenticated;
revoke all on function private.escalate_one(uuid) from public, authenticated;
revoke all on function private.escalate_vacancies() from public, authenticated;
revoke all on function private.open_vacancy(uuid, uuid, text, text) from public, authenticated;
revoke all on function private.finish_vacancy(uuid, public.vacancy_status, text, text) from public, authenticated;
revoke all on function private.notify_alert(uuid, uuid, public.notification_type, text, text, uuid, uuid, public.notification_priority, text) from public, authenticated;
revoke all on function private.tier_recipients(uuid, smallint) from public, authenticated;
revoke all on function private.vacancy_body(uuid) from public, authenticated;
revoke all on function private.vacancy_label(uuid) from public, authenticated;
revoke all on function private.allocators_at(uuid, uuid) from public, authenticated;
revoke all on function private.member_has_permission_at(uuid, uuid, text, uuid) from public, authenticated;
revoke all on function private.notification_default_priority() from public, authenticated;
revoke all on function private.on_shift_cancel_vacancies() from public, authenticated;
