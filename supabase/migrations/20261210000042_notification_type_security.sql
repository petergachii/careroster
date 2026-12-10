-- 1.2.6 — Notification type for security notices (passkey deadlines and
-- recovery). Enum values go in their own migration.
alter type public.notification_type add value if not exists 'security_notice';
