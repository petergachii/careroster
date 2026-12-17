-- 1.3.0 Rostering alerts: enum values (each in its own statement, before use).
alter type public.assignment_status add value if not exists 'withdrawn';
alter type public.notification_type add value if not exists 'vacancy_opened';
alter type public.notification_type add value if not exists 'vacancy_escalated';
alter type public.notification_type add value if not exists 'vacancy_resolved';
