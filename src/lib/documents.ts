/**
 * Employee documents (1.1.5): shared types and rules used by the pages.
 * The database enforces access and transitions; these only describe state.
 */

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES = {
  "application/pdf": ["pdf"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
} as const;
export type DocumentMime = keyof typeof DOCUMENT_TYPES;
export const DOCUMENT_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";

export type DocumentStatus = "draft" | "submitted" | "under_review" | "imported" | "approved" | "rejected" | "superseded";
export type ExpiryRule = "required" | "optional" | "none";

export type DocumentCategory = {
  id: string;
  name: string;
  description: string | null;
  expiry_rule: ExpiryRule;
  requires_review: boolean;
  employee_can_upload: boolean;
  employee_can_view: boolean;
  restricted: boolean;
  required: boolean;
  reminder_days: number;
  certification_kind: string | null;
  active: boolean;
  sort_order: number;
  blocks_rostering?: boolean;
};

export type EmployeeDocument = {
  id: string;
  employee_id: string;
  category_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  issued_on: string | null;
  expires_on: string | null;
  reference_number: string | null;
  notes: string | null;
  status: DocumentStatus;
  version: number;
  replaces_id: string | null;
  certification_id: string | null;
  qualification_id: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  replacement_requested_at: string | null;
  replacement_reason: string | null;
  superseded_at: string | null;
  /** Set for documents brought in by a bulk import (1.2.3): the path inside the archive. */
  source_path?: string | null;
  source_batch_id?: string | null;
};

/** What a document means today: stored status, with expiry applied to approved ones. */
export type EffectiveStatus = Exclude<DocumentStatus, "approved"> | "valid" | "expiring" | "expired";

/** Today's date (YYYY-MM-DD) in the organisation's time zone. */
export function todayIn(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function effectiveStatus(doc: Pick<EmployeeDocument, "status" | "expires_on">, reminderDays: number, today: string): EffectiveStatus {
  if (doc.status !== "approved") return doc.status;
  if (!doc.expires_on) return "valid";
  const left = dayDiff(today, doc.expires_on);
  if (left < 0) return "expired";
  if (left <= reminderDays) return "expiring";
  return "valid";
}

export const STATUS_LABELS: Record<EffectiveStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  imported: "Imported – verification required",
  valid: "Approved",
  expiring: "Expires soon",
  expired: "Expired",
  rejected: "Rejected",
  superseded: "Superseded",
};

export const STATUS_TONES: Record<EffectiveStatus, "neutral" | "info" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  submitted: "info",
  under_review: "info",
  imported: "warning",
  valid: "success",
  expiring: "warning",
  expired: "danger",
  rejected: "danger",
  superseded: "neutral",
};

/** Statuses that count as holding the document (it is on file or on its way). */
const HOLDS: EffectiveStatus[] = ["submitted", "under_review", "imported", "valid", "expiring"];

/** Required, active categories the employee has nothing current for. */
export function missingCategories(categories: DocumentCategory[], docs: EmployeeDocument[], today: string) {
  return categories.filter(
    (c) =>
      c.active &&
      c.required &&
      !docs.some((d) => d.category_id === c.id && HOLDS.includes(effectiveStatus(d, c.reminder_days, today))),
  );
}

/** File type from its first bytes, so a renamed file is not accepted as something else. */
export function sniffDocumentType(bytes: Uint8Array): DocumentMime | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  return null;
}

/** Problem with a chosen file before uploading, or null. */
export function checkDocumentFile(file: { name: string; size: number; type: string }): string | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const mime = (Object.keys(DOCUMENT_TYPES) as DocumentMime[]).find((m) => (DOCUMENT_TYPES[m] as readonly string[]).includes(ext));
  if (!mime || (file.type && file.type !== mime)) return "Choose a PDF, PNG or JPG file.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > DOCUMENT_MAX_BYTES) return "The file must be 10 MB or smaller.";
  return null;
}

/** Storage extension and type for an accepted file name. */
export function documentFileType(name: string): { ext: string; mime: DocumentMime } | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const mime = (Object.keys(DOCUMENT_TYPES) as DocumentMime[]).find((m) => (DOCUMENT_TYPES[m] as readonly string[]).includes(ext));
  return mime ? { ext, mime } : null;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------------ dashboard (1.1.6)

export type ComplianceState = "valid" | "expiring" | "expired" | "submitted" | "under_review" | "imported" | "rejected" | "missing";
export type ComplianceRow = {
  employee_id: string;
  employee_name: string;
  category_id: string;
  category_name: string;
  document_id: string | null;
  state: ComplianceState;
  expires_on: string | null;
  days_left: number | null;
  required: boolean;
  restricted: boolean;
  replacement_requested: boolean;
  location_ids: string[];
};
export type ComplianceFilters = { employee?: string; category?: string; location?: string; period?: string; status?: string };

export const COMPLIANCE_LABELS: Record<ComplianceState, string> = {
  valid: "Valid",
  expiring: "Expires soon",
  expired: "Expired",
  submitted: "Awaiting review",
  under_review: "Under review",
  imported: "Imported – verification required",
  rejected: "Rejected",
  missing: "Missing",
};
export const COMPLIANCE_TONES: Record<ComplianceState, "neutral" | "info" | "success" | "warning" | "danger"> = {
  valid: "success",
  expiring: "warning",
  expired: "danger",
  submitted: "info",
  under_review: "info",
  imported: "warning",
  rejected: "danger",
  missing: "danger",
};
/** "review" groups submitted, under review and imported (awaiting verification). */
export const STATUS_FILTERS = ["valid", "expiring", "expired", "review", "rejected", "missing"] as const;
export const PERIOD_FILTERS = ["expired", "30", "60", "90"] as const;

export function filterCompliance(rows: ComplianceRow[], f: ComplianceFilters): ComplianceRow[] {
  return rows.filter((r) => {
    if (f.employee && r.employee_id !== f.employee) return false;
    if (f.category && r.category_id !== f.category) return false;
    if (f.location && !r.location_ids.includes(f.location)) return false;
    if (f.status) {
      if (f.status === "review" ? !["submitted", "under_review", "imported"].includes(r.state) : r.state !== f.status) return false;
    }
    if (f.period) {
      if (f.period === "expired") {
        if (r.state !== "expired") return false;
      } else {
        const n = Number(f.period);
        if (!Number.isFinite(n) || r.days_left === null || r.days_left > n) return false;
      }
    }
    return true;
  });
}

export function summariseCompliance(rows: ComplianceRow[]) {
  const n = (pred: (r: ComplianceRow) => boolean) => rows.filter(pred).length;
  return {
    valid: n((r) => r.state === "valid"),
    expiring: n((r) => r.state === "expiring"),
    expired: n((r) => r.state === "expired"),
    review: n((r) => r.state === "submitted" || r.state === "under_review" || r.state === "imported"),
    missing: n((r) => r.state === "missing"),
    rejected: n((r) => r.state === "rejected"),
  };
}

const PRIORITY: Record<ComplianceState, number> = { expired: 0, missing: 1, rejected: 2, expiring: 3, submitted: 4, under_review: 4, imported: 4, valid: 5 };
/** Most urgent first, then soonest expiry, then name. */
export function sortCompliance(rows: ComplianceRow[]) {
  return [...rows].sort(
    (a, b) =>
      PRIORITY[a.state] - PRIORITY[b.state] ||
      (a.days_left ?? 99999) - (b.days_left ?? 99999) ||
      a.employee_name.localeCompare(b.employee_name) ||
      a.category_name.localeCompare(b.category_name),
  );
}
