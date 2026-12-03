-- 0017 Notification types for progress notes (own migration: new enum values
-- can't be used in the transaction that adds them).
alter type public.notification_type add value if not exists 'note_submitted';
alter type public.notification_type add value if not exists 'note_returned';
alter type public.notification_type add value if not exists 'note_approved';
alter type public.notification_type add value if not exists 'note_amended';
