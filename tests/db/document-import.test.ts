/**
 * Bulk employee document import from a ZIP (1.2.3, Release D): matching,
 * confirmation, recording uploaded files, verification, reconciliation and
 * rollback. Files are simulated as storage.objects rows inserted as the user.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, otherAdmin: string;
let org: string, other: string;
let jane: string, ann: string, sam1: string;
let cFirstAid: string, cPolice: string, cQual: string;
let batch: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(who: string, sql: string, p: unknown[] = []) => asUser(db, who, async (tx) => (await tx.query<T>(sql, p)).rows);
const call = async <T = unknown>(who: string, sql: string, p: unknown[] = []) =>
  asUser(db, who, async (tx) => (await one<{ r: T }>(tx, `select ${sql} as r`, p)).r);
type Row = { row_number: number; status: string; note: string | null; errors: { field: string; message: string }[]; warnings: { message: string }[]; mapped: Record<string, string>; duplicate_reason: string | null; decision: string };
const rows = async () =>
  Object.fromEntries((await as<Row>(admin, "select row_number, status, note, errors, warnings, mapped, duplicate_reason, decision from public.migration_rows where batch_id = $1 order by row_number", [batch])).map((r) => [r.row_number, r]));

async function upload(who: string, emp: string, size: number, ext = "pdf", mime = "application/pdf", o = org) {
  const path = `${o}/${emp}/${crypto.randomUUID()}.${ext}`;
  await asUser(db, who, (tx) =>
    tx.query("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('employee-documents', $1, $2, $3)", [path, who, JSON.stringify({ mimetype: mime, size })]),
  );
  return path;
}

const ENTRIES = [
  { path: "Jane Smith/First aid.pdf", size: 2048, crc32: 11 },
  { path: "Jane Smith/police check.pdf", size: 3000, crc32: 12 },
  { path: "EMP003_cpr.jpg", size: 4000, crc32: 13 },
  { path: "Sam Taylor/Other.pdf", size: 5000, crc32: 14 },
  { path: "../evil.pdf", size: 10, crc32: 15, problem: "unsafe_path" },
  { path: "__MACOSX/Jane Smith/._First aid.pdf", size: 10, crc32: 16 },
  { path: "Jane Smith/notes.docx", size: 100, crc32: 17 },
  { path: "big.pdf", size: 20_000_000, crc32: 18 },
  { path: "Jane Smith/First aid copy.pdf", size: 2048, crc32: 11 },
  { path: "misc/scan001.pdf", size: 6000, crc32: 19, manifest: { employee: "JANE@x.test", category: "qualification", issued_on: "1/2/2020", expires_on: "not a date" } },
  { path: "Bob Nobody/First aid.pdf", size: 7000, crc32: 20 },
  { path: "zeros.pdf", size: 900000, crc32: 21, problem: "suspicious_ratio" },
];

beforeAll(async () => {
  db = await createTestDb();
  [admin, coord, otherAdmin] = await Promise.all(["admin@abc.test", "coord@abc.test", "admin@sun.test"].map((e) => createUser(db, e)));
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("ABC Care", "51824753556")])).id);
  other = await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Sunshine Support", "53004085616")])).id);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator')", [org, coord]);
  const emp = async (first: string, last: string, ref: string | null, email: string | null, o = org) =>
    (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, source_reference, email) values ($1,$2,$3,$4,$5) returning id", [o, first, last, ref, email])).id;
  jane = await emp("Jane", "Smith", "EMP001", "jane@x.test");
  await emp("John", "Smith", "EMP002", null);
  ann = await emp("Ann", "Lee", "EMP003", null);
  sam1 = await emp("Sam", "Taylor", null, null);
  await emp("Sam", "Taylor", null, null);
  await emp("Jane", "Smith", null, null, other);
  const cat = async (name: string) => (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 and name = $2", [org, name])).id;
  [cFirstAid, cPolice, cQual] = await Promise.all(["First aid certificate", "National police check", "Qualification"].map(cat));
}, 120_000);

describe("starting a document import", () => {
  it("needs data.import and documents.upload for the whole organisation, and a sane file list", async () => {
    await expect(call(coord, "public.migration_create_document_batch($1,'docs.zip','fp',$2)", [org, JSON.stringify(ENTRIES)])).rejects.toThrow(/permission to import documents/);
    await expect(call(admin, "public.migration_create_document_batch($1,'docs.zip','fp',$2)", [other, JSON.stringify(ENTRIES)])).rejects.toThrow(/permission/);
    await expect(call(admin, "public.migration_create_document_batch($1,'docs.rar','fp',$2)", [org, JSON.stringify(ENTRIES)])).rejects.toThrow(/ZIP/);
    await expect(call(admin, "public.migration_create_document_batch($1,'docs.zip','fp',$2)", [org, JSON.stringify([{ path: 5 }])])).rejects.toThrow(/couldn't be read/);
    const many = Array.from({ length: 2001 }, (_, i) => ({ path: `${i}.pdf`, size: 1 }));
    await expect(call(admin, "public.migration_create_document_batch($1,'docs.zip','fp',$2)", [org, JSON.stringify(many)])).rejects.toThrow(/2,000/);
    batch = await call<string>(admin, "public.migration_create_document_batch($1,'C:\\\\tmp\\\\docs.zip','fp-1',$2)", [org, JSON.stringify(ENTRIES)]);
    expect((await one<{ status: string; source_file_name: string }>(db, "select status, source_file_name from public.migration_batches where id = $1", [batch]))).toEqual({ status: "ready", source_file_name: "docs.zip" });
  });

  it("suggests employees and categories with how they were found, and asks a person when unsure", async () => {
    const r = await rows();
    expect(r[1]).toMatchObject({ status: "valid", mapped: expect.objectContaining({ employee_id: jane, employee_method: "Name", category_id: cFirstAid, category_method: "Words in the path" }) });
    expect(r[2].status).toBe("invalid");
    expect(r[2].mapped).toMatchObject({ employee_id: jane, category_id: cPolice, category_confidence: 0.7 });
    expect(r[2].errors).toEqual([{ field: "category", message: "Check the suggested category (Words in the path)" }]);
    expect(r[3]).toMatchObject({ status: "valid", mapped: expect.objectContaining({ employee_id: ann, employee_method: "Employee ID", ext: "jpg" }) });
    expect(r[4].errors[0].message).toBe('More than one employee is called "Sam Taylor"');
    expect(r[10]).toMatchObject({ status: "invalid", mapped: expect.objectContaining({ employee_id: jane, employee_method: "Email", category_id: cQual, issued_on: "2020-02-01" }) });
    expect(r[10].errors.map((e) => e.field)).toEqual(["dates"]);
    expect(r[11].errors[0]).toEqual({ field: "employee", message: "Choose the employee" });
  });

  it("skips what can't be imported, with the reason, and flags the same file twice", async () => {
    const r = await rows();
    expect([5, 6, 7, 8, 12].map((n) => [r[n].status, r[n].note])).toEqual([
      ["skipped", 'Unsafe path (absolute or containing "..")'],
      ["skipped", "System file"],
      ["skipped", "Not a PDF, PNG or JPG"],
      ["skipped", "Larger than 10 MB"],
      ["skipped", "Compressed far more than a document can be (possible zip bomb)"],
    ]);
    expect(r[9]).toMatchObject({ status: "duplicate", duplicate_reason: "Same file as row 1", decision: "skip" });
  });

  it("keeps the list away from people without data.import and other organisations", async () => {
    expect(await as(coord, "select 1 from public.migration_rows where batch_id = $1", [batch])).toHaveLength(0);
    expect(await as(otherAdmin, "select 1 from public.migration_batches where id = $1", [batch])).toHaveLength(0);
    await expect(call(otherAdmin, "public.migration_set_document_row($1,2,'{\"confirm\":true}')", [batch])).rejects.toThrow(/Import not found/);
  });

  it("refuses spreadsheet steps on a document import", async () => {
    await expect(call(admin, "public.migration_set_mapping($1,'{}','{\"unmapped_acknowledged\":true}')", [batch])).rejects.toThrow(/spreadsheet imports/);
  });
});

describe("confirming and correcting", () => {
  it("records a person's choices and re-checks the row", async () => {
    await call(admin, "public.migration_set_document_row($1,2,'{\"confirm\":true}')", [batch]);
    await call(admin, "public.migration_set_document_row($1,4,$2)", [batch, JSON.stringify({ employee_id: sam1 })]);
    await call(admin, "public.migration_set_document_row($1,10,$2)", [batch, JSON.stringify({ expires_on: "2019-01-01" })]);
    let r = await rows();
    expect(r[2].status).toBe("valid");
    expect(r[4]).toMatchObject({ status: "valid", mapped: expect.objectContaining({ employee_method: "Chosen by you" }) });
    expect(r[10].errors).toEqual([{ field: "dates", message: "Expires before it was issued" }]);
    await call(admin, "public.migration_set_document_row($1,10,$2)", [batch, JSON.stringify({ expires_on: "31/12/2030" })]);
    await call(admin, "public.migration_set_document_row($1,11,$2)", [batch, JSON.stringify({ decision: "skip" })]);
    r = await rows();
    expect(r[10]).toMatchObject({ status: "valid", mapped: expect.objectContaining({ expires_on: "2030-12-31" }) });
    await expect(call(admin, "public.migration_set_document_row($1,4,$2)", [batch, JSON.stringify({ employee_id: crypto.randomUUID() })])).rejects.toThrow(/Employee not found/);
    await expect(call(admin, "public.migration_set_document_row($1,5,$2)", [batch, JSON.stringify({ confirm: true })])).rejects.toThrow(/File not found/);
  });
});

const paths: Record<number, string> = {};
describe("recording uploaded files", () => {
  beforeAll(async () => {
    await call(admin, "public.migration_approve($1)", [batch]);
  });

  it("creates the document as imported (not approved), once, from a matching upload", async () => {
    paths[1] = await upload(admin, jane, 2048);
    const id = await call<string>(admin, "public.migration_import_document($1,1,$2)", [batch, paths[1]]);
    expect(await call<string>(admin, "public.migration_import_document($1,1,$2)", [batch, paths[1]])).toBe(id);
    const d = await one<{ status: string; source_path: string; file_name: string; uploaded_by: string }>(db, "select status, source_path, file_name, uploaded_by from public.employee_documents where id = $1", [id]);
    expect(d).toEqual({ status: "imported", source_path: "Jane Smith/First aid.pdf", file_name: "First aid.pdf", uploaded_by: admin });
    const ev = await one<{ action: string; reason: string }>(db, "select action, reason from public.employee_document_events where document_id = $1", [id]);
    expect(ev).toEqual({ action: "imported", reason: "Imported from docs.zip: Jane Smith/First aid.pdf" });
  });

  it("refuses uploads that don't match the archive entry, another employee's folder, or someone else's file", async () => {
    const wrongSize = await upload(admin, jane, 9999);
    await expect(call(admin, "public.migration_import_document($1,2,$2)", [batch, wrongSize])).rejects.toThrow(/doesn't match/);
    const otherFolder = await upload(admin, ann, 3000);
    await expect(call(admin, "public.migration_import_document($1,2,$2)", [batch, otherFolder])).rejects.toThrow(/Upload not found/);
    const wrongType = await upload(admin, jane, 3000, "pdf", "image/png");
    await expect(call(admin, "public.migration_import_document($1,2,$2)", [batch, wrongType])).rejects.toThrow(/PDF, PNG or JPG/);
    await expect(call(admin, "public.migration_import_document($1,9,$2)", [batch, await upload(admin, jane, 2048)])).rejects.toThrow(/isn't approved/);
    await expect(call(admin, "public.migration_import_document($1,11,$2)", [batch, await upload(admin, jane, 7000)])).rejects.toThrow(/isn't approved/);
  });

  it("removes a record whose file fails the content check, and records failures", async () => {
    paths[2] = await upload(admin, jane, 3000);
    await call(admin, "public.migration_import_document($1,2,$2)", [batch, paths[2]]);
    expect(await call<string>(admin, "public.migration_discard_document($1,2,'Not a real PDF')", [batch])).toBe(paths[2]);
    expect((await rows())[2]).toMatchObject({ status: "failed", note: "Not a real PDF" });
    expect(await asUser(db, admin, async (tx) => (await one<{ ok: boolean }>(tx, "select private.can_remove_import_file($1) ok", [paths[2]])).ok)).toBe(true);
    await call(admin, "public.migration_fail_document($1,4,'Network error')", [batch]);
    await expect(call(admin, "public.migration_finish_documents($1)", [batch])).rejects.toThrow(/haven't been uploaded/);
    paths[3] = await upload(admin, ann, 4000, "jpg", "image/jpeg");
    await call(admin, "public.migration_import_document($1,3,$2)", [batch, paths[3]]);
    paths[10] = await upload(admin, jane, 6000);
    await call(admin, "public.migration_import_document($1,10,$2)", [batch, paths[10]]);
    await call(admin, "public.migration_finish_documents($1)", [batch]);
    const b = await one<{ status: string; reconciliation: Record<string, number> }>(db, "select status, reconciliation from public.migration_batches where id = $1", [batch]);
    expect(b.status).toBe("imported");
    expect(b.reconciliation).toMatchObject({ rows_in_file: 12, imported: 3, records_found: 3, failed: 2, skipped: 7 });
  });

  it("counts imported documents as awaiting verification, not missing and not valid", async () => {
    const c = await as<{ state: string; category_name: string }>(admin, "select state, category_name from public.document_compliance($1) where employee_id = $2", [org, jane]);
    expect(c.find((x) => x.category_name === "First aid certificate")?.state).toBe("imported");
  });
});

describe("verification and rollback", () => {
  it("a reviewer verifies or rejects an imported document; the employee is told", async () => {
    const [d] = await as<{ id: string }>(admin, "select id from public.employee_documents where source_batch_id = $1 and source_path = 'misc/scan001.pdf'", [batch]);
    await call(admin, "public.review_employee_document($1,'approve','Checked against the original')", [d.id]);
    expect((await one<{ status: string }>(db, "select status from public.employee_documents where id = $1", [d.id])).status).toBe("approved");
  });

  it("removes only unverified, unchanged imports and returns their files for deletion", async () => {
    await expect(call(admin, "public.migration_rollback_chunk($1,'short',10)", [batch])).rejects.toThrow(/at least 10/);
    const out = await call<{ done: boolean; paths: string[] }>(admin, "public.migration_rollback_chunk($1,'Wrong archive uploaded',10)", [batch]);
    expect(out.paths.sort()).toEqual([paths[1], paths[3]].sort());
    expect((await call<{ done: boolean }>(admin, "public.migration_rollback_chunk($1,'',10)", [batch])).done).toBe(true);
    const r = await rows();
    expect([r[1].status, r[3].status, r[10].status]).toEqual(["rolled_back", "rolled_back", "kept"]);
    expect(r[10].note).toMatch(/Verified or changed/);
    expect((await db.query("select 1 from public.employee_documents where source_batch_id = $1", [batch])).rows).toHaveLength(1);
    // Anyone who can import may remove the rolled-back files; others may not.
    expect(await asUser(db, admin, async (tx) => (await one<{ ok: boolean }>(tx, "select private.can_remove_import_file($1) ok", [paths[1]])).ok)).toBe(true);
    const del = await asUser(db, coord, async (tx) => (await tx.query("delete from storage.objects where name = $1 returning name", [paths[1]])).rows);
    expect(del).toHaveLength(0);
    const delAdmin = await asUser(db, admin, async (tx) => (await tx.query("delete from storage.objects where name = $1 returning name", [paths[1]])).rows);
    expect(delAdmin).toHaveLength(1);
    expect(await asUser(db, admin, async (tx) => (await one<{ ok: boolean }>(tx, "select private.can_remove_import_file($1) ok", [paths[10]])).ok)).toBe(false);
  });
});
