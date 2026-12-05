export type BatchStatus =
  | "uploading"
  | "mapping"
  | "validating"
  | "ready"
  | "importing"
  | "imported"
  | "rolling_back"
  | "rolled_back"
  | "cancelled";

export type RowStatus = "pending" | "valid" | "invalid" | "duplicate" | "imported" | "skipped" | "failed" | "rolled_back" | "kept";

export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = {
  uploading: "Upload not finished",
  mapping: "Choose columns",
  validating: "Checking",
  ready: "Ready to review",
  importing: "Importing",
  imported: "Imported",
  rolling_back: "Rolling back",
  rolled_back: "Rolled back",
  cancelled: "Cancelled",
};

export const ROW_STATUS_LABELS: Record<RowStatus, string> = {
  pending: "Not checked",
  valid: "Ready",
  invalid: "Has errors",
  duplicate: "Possible duplicate",
  imported: "Imported",
  skipped: "Skipped",
  failed: "Failed",
  rolled_back: "Removed by rollback",
  kept: "Kept",
};

export type Batch = {
  id: string;
  entity: "employees" | "participants" | "employee_documents";
  source_file_name: string;
  source_kind: "csv" | "xlsx" | "zip";
  source_fingerprint: string | null;
  source_sheet: string | null;
  header: string[];
  mapping: Record<string, { column: number; method: string; confidence: number; confirmed: boolean }>;
  options: { unmapped_acknowledged?: boolean; match_names?: boolean };
  status: BatchStatus;
  row_count: number;
  valid_count: number;
  invalid_count: number;
  duplicate_count: number;
  imported_count: number;
  skipped_count: number;
  failed_count: number;
  rolled_back_count: number;
  kept_count: number;
  reconciliation: { rows_in_file: number; imported: number; records_found: number; skipped: number; invalid: number; failed: number; checked_at: string } | null;
  created_by: string | null;
  created_at: string;
  validated_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  imported_at: string | null;
  rolled_back_at: string | null;
  rollback_reason: string | null;
  retain_until: string | null;
  purged_at: string | null;
};

export const BATCH_COLUMNS =
  "id, entity, source_file_name, source_kind, source_fingerprint, source_sheet, header, mapping, options, status, row_count, valid_count, invalid_count, duplicate_count, imported_count, skipped_count, failed_count, rolled_back_count, kept_count, reconciliation, created_by, created_at, validated_at, approved_by, approved_at, imported_at, rolled_back_at, rollback_reason, retain_until, purged_at";
