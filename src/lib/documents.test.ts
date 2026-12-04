import { describe, expect, it } from "vitest";
import {
  checkDocumentFile,
  documentFileType,
  effectiveStatus,
  missingCategories,
  sniffDocumentType,
  todayIn,
  type DocumentCategory,
  type EmployeeDocument,
} from "./documents";

const cat = (over: Partial<DocumentCategory> = {}): DocumentCategory => ({
  id: "c1", name: "Screening", description: null, expiry_rule: "required", requires_review: true,
  employee_can_upload: true, employee_can_view: true, restricted: false, required: true, reminder_days: 30,
  certification_kind: null, active: true, sort_order: 1, ...over,
});
const doc = (over: Partial<EmployeeDocument> = {}) =>
  ({ id: "d1", category_id: "c1", status: "approved", expires_on: "2027-06-30", ...over }) as EmployeeDocument;

describe("effectiveStatus", () => {
  const today = "2027-01-01";
  it("applies expiry to approved documents only", () => {
    expect(effectiveStatus(doc(), 30, today)).toBe("valid");
    expect(effectiveStatus(doc({ expires_on: "2027-01-20" }), 30, today)).toBe("expiring");
    expect(effectiveStatus(doc({ expires_on: "2027-01-01" }), 0, today)).toBe("expiring"); // last valid day
    expect(effectiveStatus(doc({ expires_on: "2026-12-31" }), 30, today)).toBe("expired");
    expect(effectiveStatus(doc({ expires_on: null }), 30, today)).toBe("valid");
    expect(effectiveStatus(doc({ status: "submitted", expires_on: "2020-01-01" }), 30, today)).toBe("submitted");
  });
});

describe("missingCategories", () => {
  const today = "2027-01-01";
  it("lists required categories without a current document", () => {
    const cats = [cat(), cat({ id: "c2", required: false }), cat({ id: "c3", active: false })];
    expect(missingCategories(cats, [], today).map((c) => c.id)).toEqual(["c1"]);
    expect(missingCategories(cats, [doc()], today)).toEqual([]);
    expect(missingCategories(cats, [doc({ status: "submitted" })], today)).toEqual([]);
    expect(missingCategories(cats, [doc({ expires_on: "2026-01-01" })], today).map((c) => c.id)).toEqual(["c1"]);
    expect(missingCategories(cats, [doc({ status: "rejected" })], today).map((c) => c.id)).toEqual(["c1"]);
  });
});

describe("file checks", () => {
  it("recognises PDF, PNG and JPEG by content", () => {
    expect(sniffDocumentType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffDocumentType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffDocumentType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffDocumentType(new TextEncoder().encode("MZ\x90\x00"))).toBeNull();
    expect(sniffDocumentType(new Uint8Array([]))).toBeNull();
  });
  it("checks type and size before upload", () => {
    expect(checkDocumentFile({ name: "a.PDF", size: 10, type: "application/pdf" })).toBeNull();
    expect(checkDocumentFile({ name: "a.jpeg", size: 10, type: "image/jpeg" })).toBeNull();
    expect(checkDocumentFile({ name: "a.exe", size: 10, type: "" })).toMatch(/PDF/);
    expect(checkDocumentFile({ name: "a.pdf", size: 10, type: "image/png" })).toMatch(/PDF/);
    expect(checkDocumentFile({ name: "a.pdf", size: 10 * 1024 * 1024 + 1, type: "application/pdf" })).toMatch(/10 MB/);
    expect(checkDocumentFile({ name: "a.pdf", size: 0, type: "application/pdf" })).toMatch(/empty/);
    expect(documentFileType("scan.JPG")).toEqual({ ext: "jpg", mime: "image/jpeg" });
  });
  it("gives today's date in the organisation's time zone", () => {
    const at = new Date("2027-01-01T14:30:00Z"); // 1:30am on 2 Jan in Melbourne
    expect(todayIn("Australia/Melbourne", at)).toBe("2027-01-02");
    expect(todayIn("UTC", at)).toBe("2027-01-01");
  });
});
