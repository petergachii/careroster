-- =============================================================================
-- 1.2.1 — Notification type for platform support access (enum values need
-- their own migration). Organisation administrators are told whenever
-- CareRoster support opens, is approved for, or uses access to their data.
-- =============================================================================
alter type public.notification_type add value if not exists 'platform_support';
