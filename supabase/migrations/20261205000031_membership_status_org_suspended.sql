-- =============================================================================
-- 1.2.0 — Membership status for platform suspension (enum values need their
-- own migration before they can be used).
--
-- 'org_suspended' is set only by the platform when a whole organisation is
-- suspended, and cleared only by reactivation. It is distinct from
-- 'suspended', which an organisation's own administrators set for one person.
-- =============================================================================
alter type public.membership_status add value if not exists 'org_suspended';
