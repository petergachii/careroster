-- =============================================================================
-- 1.2.3 — Enum values for bulk document import (own migration: a new enum
-- value can't be used in the same transaction that adds it)
--
--   document_status  'imported'            Imported – verification required
--   migration_entity 'employee_documents'  a ZIP of employee documents
-- =============================================================================
alter type public.document_status add value if not exists 'imported';
alter type public.migration_entity add value if not exists 'employee_documents';
