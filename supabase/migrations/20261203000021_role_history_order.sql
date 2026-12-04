-- =============================================================================
-- 1.1.1 — Role history in a reliable order
-- Two changes made within the same millisecond had equal timestamps, so the
-- history could list them in either order. A sequence number breaks the tie.
-- Additive: new column filled automatically; role_history keeps its signature.
-- =============================================================================
alter table public.role_change_events add column seq bigint generated always as identity;

create or replace function public.role_history(p_role uuid)
returns table (id uuid, action text, added text[], removed text[], details jsonb, actor_name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, e.action, e.added, e.removed, e.details, coalesce(p.full_name, 'System'), e.created_at
  from public.role_change_events e
  join public.roles r on r.id = e.role_id
  left join public.user_profiles p on p.id = e.actor_id
  where e.role_id = p_role
    and private.has_permission(r.organisation_id, 'roles.manage')
  order by e.seq desc
  limit 200;
$$;
