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

export type DocumentStatus = "draft" | "submitted" | "under_review" | "approved" | "rejected" | "superseded";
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
  valid: "success",
  expiring: "warning",
  expired: "danger",
  rejected: "danger",
  superseded: "neutral",
};

/** Statuses that count as holding the document (it is on file or on its way). */
const HOLDS: EffectiveStatus[] = ["submitted", "under_review", "valid", "expiring"];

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
