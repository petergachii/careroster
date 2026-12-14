-- 1.2.9 (part 1): a new attendance exception kind for a clock-out without the
-- required progress note. Enum values must be committed before they're used,
-- so this is its own migration (same pattern as the notification types).
alter type public.attendance_exception_kind add value if not exists 'missing_progress_note';
