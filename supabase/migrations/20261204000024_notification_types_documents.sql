-- 1.1.5 Employee documents: notification types (own migration: new enum
-- values cannot be used in the transaction that adds them).
alter type public.notification_type add value if not exists 'document_submitted';
alter type public.notification_type add value if not exists 'document_approved';
alter type public.notification_type add value if not exists 'document_rejected';
alter type public.notification_type add value if not exists 'document_replacement_requested';
alter type public.notification_type add value if not exists 'document_added';
