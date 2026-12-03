-- 0014 New notification types for attendance (enum values must be added in
-- their own migration before they are used).
alter type public.notification_type add value if not exists 'attendance_exception';
alter type public.notification_type add value if not exists 'attendance_corrected';
