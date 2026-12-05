-- =============================================================================
-- 1.1.9 — Rate limiting for sign-in, sign-up and password reset
--
-- Our server calls Supabase Auth, so Supabase's own per-IP limits see Vercel's
-- addresses rather than the visitor's. The app now counts attempts itself,
-- keyed by hashes the server builds from the visitor's IP address (and the
-- email for sign-in and reset). Raw IPs and emails are never stored.
--
-- Additive only: one table and one log table in the private schema (not
-- reachable through the API) and one function.
-- =============================================================================

create table private.rate_limits (
  key           text primary key check (key ~ '^[0-9a-f]{64}$'),
  window_start  timestamptz not null default now(),
  hits          integer not null default 0
);
create index rate_limits_window_idx on private.rate_limits (window_start);

-- Suspicious activity: recorded once per key per window when a limit trips.
create table private.security_events (
  id          bigint generated always as identity primary key,
  kind        text not null check (char_length(kind) between 1 and 40),
  key_prefix  text not null check (char_length(key_prefix) <= 12),
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index security_events_created_idx on private.security_events (created_at desc);

-- Count one attempt. Returns 0 when allowed, otherwise the seconds until the
-- window resets. Callable signed-out (sign-in happens before there is a user).
-- A caller can only add to counters; it can't read or clear them.
create or replace function public.check_rate_limit(p_key text, p_limit integer, p_window_seconds integer, p_kind text default 'auth')
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_hits integer;
  v_start timestamptz;
  v_window interval;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'Invalid key' using errcode = '22023'; end if;
  if p_limit is null or p_limit not between 1 and 1000 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  if p_window_seconds is null or p_window_seconds not between 10 and 86400 then raise exception 'Invalid window' using errcode = '22023'; end if;
  v_window := make_interval(secs => p_window_seconds);

  insert into private.rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start <= now() - v_window then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - v_window then now() else r.window_start end
  returning hits, window_start into v_hits, v_start;

  -- Keep the table small.
  if random() < 0.02 then
    delete from private.rate_limits where window_start < now() - interval '1 day';
  end if;

  if v_hits > p_limit then
    if v_hits = p_limit + 1 then
      insert into private.security_events (kind, key_prefix, detail)
      values (left(coalesce(nullif(btrim(p_kind), ''), 'auth'), 40) || '_rate_limited', left(p_key, 12),
              jsonb_build_object('limit', p_limit, 'window_seconds', p_window_seconds));
    end if;
    return greatest(1, ceil(extract(epoch from (v_start + v_window - now())))::integer);
  end if;
  return 0;
end $$;

revoke all on table private.rate_limits from public, anon, authenticated;
revoke all on table private.security_events from public, anon, authenticated;
revoke all on function public.check_rate_limit(text, integer, integer, text) from public;
grant execute on function public.check_rate_limit(text, integer, integer, text) to anon, authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
revoke all on function private.complete_invitation(uuid, uuid) from authenticated;
revoke all on function private.ensure_employee_for_member(uuid, uuid) from authenticated;
revoke all on function private.seed_document_categories(uuid) from authenticated;
revoke all on function private.send_document_reminders() from authenticated;
revoke all on function private.generate_pattern_shifts(public.shift_recurrences, date, date, text) from authenticated;
revoke all on function private.notify_roster_batch(uuid, uuid, public.notification_type, text, text, uuid) from authenticated;
