-- 1.1.6 Document expiry reminders: notification types (own transaction).
alter type public.notification_type add value if not exists 'document_expiring';
alter type public.notification_type add value if not exists 'document_expired';
