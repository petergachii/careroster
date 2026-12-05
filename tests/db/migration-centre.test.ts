/**
 * Migration Centre (1.2.2, Release C): staging, mapping, validation,
 * duplicates, import, reconciliation and rollback, against the real migrations.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, otherAdmin: string;
let org: string, other: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(who: string, sql: string, p: unknown[] = []) => asUser(db, who, async (tx) => (await tx.query<T>(sql, p)).rows);
const call = async <T = unknown>(who: string, sql: string, p: unknown[] = []) =>
  asUser(db, who, async (tx) => (await one<{ r: T }>(tx, `select ${sql} as r`, p)).r);

const EMP_HEADER = ["Employee ID", "Given Name", "Surname", "Email Address", "Mobile", "State", "Postcode", "Start Date", "Notes"];
const empMapping = {
  source_reference: { column: 0, method: "synonym", confidence: 0.9, confirmed: true },
  first_name: { column: 1, method: "synonym", confidence: 0.9, confirmed: true },
  last_name: { column: 2, method: "synonym", confidence: 0.9, confirmed: true },
  email: { column: 3, method: "similar", confidence: 0.7, confirmed: true },
  phone: { column: 4, method: "synonym", confidence: 0.9, confirmed: true },
  state: { column: 5, method: "exact", confidence: 1, confirmed: true },
  postcode: { column: 6, method: "exact", confidence: 1, confirmed: true },
  commencement_date: { column: 7, method: "synonym", confidence: 0.9, confirmed: true },
};

async function stage(who: string, entity: string, header: string[], rows: (string | null)[][], o = org) {
  const id = await call<string>(who, "public.migration_create_batch($1,$2,$3,'csv',null,$4)", [o, entity, "export.csv", JSON.stringify(header)]);
  await call(who, "public.migration_add_rows($1,1,$2)", [id, JSON.stringify(rows)]);
  await call(who, "public.migration_finish_upload($1,$2)", [id, rows.length]);
  return id;
}
async function validate(who: string, id: string, mapping: object, options: object = { unmapped_acknowledged: true }) {
  await call(who, "public.migration_set_mapping($1,$2,$3)", [id, JSON.stringify(mapping), JSON.stringify(options)]);
  let next: number | null = 1;
  while (next !== null) next = await call<number | null>(who, "public.migration_validate_chunk($1,$2,2)", [id, next]);
  await call(who, "public.migration_finish_validation($1)", [id]);
}
async function importAll(who: string, id: string) {
  await call(who, "public.migration_approve($1)", [id]);
  for (let i = 0; i < 20; i++) {
    const r = await call<{ done: boolean }>(who, "public.migration_import_chunk($1,2)", [id]);
    if (r.done) return;
  }
  throw new Error("import did not finish");
}
async function rollbackAll(who: string, id: string, reason = "Wrong file exported from the old system") {
  for (let i = 0; i < 20; i++) {
    const r = await call<{ done: boolean }>(who, "public.migration_rollback_chunk($1,$2,2)", [id, reason]);
    if (r.done) return;
  }
  throw new Error("rollback did not finish");
}
const rowsOf = (id: string) =>
  as<{ row_number: number; status: string; errors: { field: string; message: string }[]; warnings: { message: string }[]; mapped: Record<string, string>; duplicate_kind: string | null; duplicate_reason: string | null; note: string | null }>(
    admin, "select row_number, status, errors, warnings, mapped, duplicate_kind, duplicate_reason, note from public.migration_rows where batch_id = $1 order by row_number", [id]);

beforeAll(async () => {
  db = await createTestDb();
  [admin, coord, otherAdmin] = await Promise.all(["admin@abc.test", "coord@abc.test", "admin@sun.test"].map((e) => createUser(db, e)));
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("ABC Care", "51824753556")])).id);
  other = await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Sunshine Support", "53004085616")])).id);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator')", [org, coord]);
  await db.query("insert into public.employees (organisation_id, first_name, last_name, email, phone) values ($1,'Existing','Person','dup@abc.test','0400 999 888')", [org]);
}, 120_000);

describe("who can import", () => {
  it("needs data.import plus the manage permission; administrators have it, coordinators don't", async () => {
    await expect(call(coord, "public.migration_create_batch($1,'employees','a.csv','csv',null,'[\"A\"]')", [org])).rejects.toThrow(/permission to import/);
    await expect(call(admin, "public.migration_create_batch($1,'employees','a.csv','csv',null,'[\"A\"]')", [other])).rejects.toThrow(/permission to import/);
    expect(await call<string>(admin, "public.migration_create_batch($1,'employees','C:\\\\Users\\\\x\\\\a.csv','csv',null,'[\"A\"]')", [org])).toMatch(/-/);
    expect((await as<{ source_file_name: string }>(admin, "select source_file_name from public.migration_batches order by created_at desc limit 1"))[0].source_file_name).toBe("a.csv");
  });

  it("keeps staged rows away from people without data.import and from other organisations", async () => {
    const id = await stage(admin, "employees", ["First", "Last"], [["Ann", "Lee"]]);
    expect(await as(coord, "select * from public.migration_rows where batch_id = $1", [id])).toHaveLength(0);
    expect(await as(otherAdmin, "select * from public.migration_batches where id = $1", [id])).toHaveLength(0);
    await expect(call(otherAdmin, "public.migration_cancel($1)", [id])).rejects.toThrow(/Import not found/);
    await expect(asUser(db, admin, (tx) => tx.query("update public.migration_rows set raw = '[]' where batch_id = $1", [id]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, admin, (tx) => tx.query("delete from public.migration_batches where id = $1", [id]))).rejects.toThrow(/permission denied/);
  });
});

describe("upload", () => {
  it("accepts rows in order, tolerates a repeated chunk and checks the total", async () => {
    const id = await call<string>(admin, "public.migration_create_batch($1,'employees','x.csv','csv',null,'[\"A\",\"B\"]')", [org]);
    expect(await call(admin, "public.migration_add_rows($1,1,$2)", [id, JSON.stringify([["a", "b"], ["c", "d"]])])).toBe(2);
    expect(await call(admin, "public.migration_add_rows($1,1,$2)", [id, JSON.stringify([["a", "b"], ["c", "d"]])])).toBe(2);
    await expect(call(admin, "public.migration_add_rows($1,7,$2)", [id, JSON.stringify([["e"]])])).rejects.toThrow(/out of order/);
    await expect(call(admin, "public.migration_add_rows($1,3,$2)", [id, JSON.stringify([["a", "b", "c"]])])).rejects.toThrow(/at most 2 text cells/);
    await expect(call(admin, "public.migration_add_rows($1,3,$2)", [id, JSON.stringify([[{ x: 1 }]])])).rejects.toThrow(/text cells/);
    await expect(call(admin, "public.migration_finish_upload($1,5)", [id])).rejects.toThrow(/Only 2 of 5/);
    await call(admin, "public.migration_finish_upload($1,2)", [id]);
    await expect(call(admin, "public.migration_add_rows($1,3,$2)", [id, JSON.stringify([["e", "f"]])])).rejects.toThrow(/mapping, so that step/);
  });
});

describe("mapping", () => {
  let id: string;
  beforeAll(async () => {
    id = await stage(admin, "employees", EMP_HEADER, [["E1", "Ann", "Lee", "ann@x.test", "", "", "", "", ""]]);
  });
  it("refuses unknown fields, unconfirmed guesses, missing required fields and silently dropped columns", async () => {
    const set = (m: object, o: object = { unmapped_acknowledged: true }) =>
      call(admin, "public.migration_set_mapping($1,$2,$3)", [id, JSON.stringify(m), JSON.stringify(o)]);
    await expect(set({ ...empMapping, salary: { column: 8, method: "manual", confidence: 1, confirmed: true } })).rejects.toThrow(/Unknown field salary/);
    await expect(set({ ...empMapping, email: { column: 3, method: "similar", confidence: 0.7, confirmed: false } })).rejects.toThrow(/Confirm the suggested column for email/);
    const noLast = Object.fromEntries(Object.entries(empMapping).filter(([k]) => k !== "last_name"));
    await expect(set(noLast)).rejects.toThrow(/Choose a column for: last_name/);
    await expect(set(empMapping, {})).rejects.toThrow(/not mapped/);
    await expect(set({ ...empMapping, position: { column: 1, method: "manual", confidence: 1, confirmed: true } })).rejects.toThrow(/only fill one field/);
    await expect(set({ ...empMapping, position: { column: 99, method: "manual", confidence: 1, confirmed: true } })).rejects.toThrow(/Invalid mapping/);
    await set(empMapping);
    expect((await as<{ status: string }>(admin, "select status from public.migration_batches where id = $1", [id]))[0].status).toBe("validating");
  });
});

describe("validation and duplicates", () => {
  let id: string;
  beforeAll(async () => {
    id = await stage(admin, "employees", EMP_HEADER, [
      ["E1", "Ann", "Lee", "ANN@x.test", "412 345 678", "Victoria", "800", "3/2/2024", "kept in staging"],
      ["E2", "Bob", "", "bob@", "12", "Vic", "30000", "31/02/2024", ""],
      ["E1", "Ann", "Again", "ann2@x.test", "", "", "", "2024-01-05", ""],
      ["E3", "Cat", "Kim", "dup@abc.test", "", "", "", "5 Mar 2023", ""],
      ["E4", "Existing", "Person", "", "", "", "", "", ""],
      ["E5", "Dan", "Ng", "", "+61 400 999 888", "", "", "", ""],
      ["E6", "Eve", "Ho", "eve@x.test", "", "", "", "03/15/2024", ""],
    ]);
    await validate(admin, id, empMapping);
  });

  it("cleans values the way Australians write them and explains each error", async () => {
    const r = await rowsOf(id);
    expect(r[0]).toMatchObject({ status: "valid" });
    expect(r[0].mapped).toMatchObject({ email: "ann@x.test", phone: "0412345678", state: "VIC", postcode: "0800", commencement_date: "2024-02-03", source_reference: "E1" });
    expect(r[0].warnings.map((w) => w.message).join(" ")).toMatch(/phone number.*postcode/);
    expect(r[1].status).toBe("invalid");
    expect(r[1].errors.map((e) => e.field).sort()).toEqual(["commencement_date", "email", "last_name", "phone", "postcode"]);
    expect(r[1].errors.find((e) => e.field === "commencement_date")?.message).toMatch(/Not a date/);
    expect(r[6].status).toBe("invalid"); // 03/15/2024 is not a day-first date
    expect(r[3].mapped.commencement_date).toBe("2023-03-05");
  });

  it("flags duplicates within the file and against existing employees without merging", async () => {
    const r = await rowsOf(id);
    expect(r[2]).toMatchObject({ status: "duplicate", duplicate_kind: "hard", duplicate_reason: "Same ID as row 1" });
    expect(r[3]).toMatchObject({ status: "duplicate", duplicate_kind: "soft", duplicate_reason: "Same email as an existing employee" });
    expect(r[4]).toMatchObject({ status: "duplicate", duplicate_kind: "soft", duplicate_reason: "Same name as an existing employee" });
    expect(r[5]).toMatchObject({ status: "duplicate", duplicate_kind: "soft", duplicate_reason: "Same phone number as an existing employee" });
    const b = (await as<{ valid_count: number; invalid_count: number; duplicate_count: number; status: string }>(admin,
      "select valid_count, invalid_count, duplicate_count, status from public.migration_batches where id = $1", [id]))[0];
    expect(b).toEqual({ valid_count: 1, invalid_count: 2, duplicate_count: 4, status: "ready" });
  });

  it("lets a person import a possible duplicate as someone new, never an exact one", async () => {
    await expect(call(admin, "public.migration_set_decision($1,3,'import')", [id])).rejects.toThrow(/can't be imported/);
    await call(admin, "public.migration_set_decision($1,6,'import')", [id]);
  });

  it("imports only valid rows (re-checking IDs), tags each record and reconciles by count", async () => {
    // Someone adds E5 by hand after the check.
    await db.query("insert into public.employees (organisation_id, first_name, last_name, source_reference) values ($1,'Dan','Manual','e5')", [org]);
    await importAll(admin, id);
    const r = await rowsOf(id);
    expect(r.map((x) => x.status)).toEqual(["imported", "invalid", "skipped", "skipped", "skipped", "skipped", "invalid"]);
    expect(r[5].duplicate_reason).toBe("A matching record was added after the check");
    const created = await as<{ first_name: string; source_reference: string; created_by: string }>(admin,
      "select first_name, source_reference, created_by from public.employees where source_batch_id = $1", [id]);
    expect(created).toEqual([{ first_name: "Ann", source_reference: "E1", created_by: admin }]);
    const b = (await as<{ status: string; imported_count: number; reconciliation: Record<string, number> }>(admin,
      "select status, imported_count, reconciliation from public.migration_batches where id = $1", [id]))[0];
    expect(b.status).toBe("imported");
    expect(b.reconciliation).toMatchObject({ rows_in_file: 7, imported: 1, records_found: 1, skipped: 4, invalid: 2, failed: 0 });
    const audit = await as<{ reason: string }>(admin, "select reason from public.audit_logs where entity_type = 'employees' and action = 'insert' and reason is not null");
    expect(audit.map((a) => a.reason)).toContain("Imported from export.csv (Migration Centre)");
  });
});

describe("rollback", () => {
  it("removes untouched records and keeps anything changed, in use or linked", async () => {
    const id = await stage(admin, "employees", ["ID", "First", "Last"], [["R1", "Rae", "One"], ["R2", "Ray", "Two"], ["R3", "Rex", "Three"], ["R4", "Roy", "Four"]]);
    await validate(admin, id, {
      source_reference: { column: 0, method: "manual", confidence: 1, confirmed: true },
      first_name: { column: 1, method: "manual", confidence: 1, confirmed: true },
      last_name: { column: 2, method: "manual", confidence: 1, confirmed: true },
    });
    await importAll(admin, id);
    const ids = Object.fromEntries((await db.query<{ source_reference: string; id: string }>(
      "select source_reference, id from public.employees where source_batch_id = $1", [id])).rows.map((r) => [r.source_reference, r.id]));
    await new Promise((r) => setTimeout(r, 5));
    await db.query("update public.employees set position = 'Team leader' where id = $1", [ids.R2]);
    await db.query("insert into public.employee_qualifications (organisation_id, employee_id, name) values ($1,$2,'Cert III')", [org, ids.R3]);

    await expect(call(admin, "public.migration_rollback_chunk($1,'oops',10)", [id])).rejects.toThrow(/at least 10/);
    await expect(call(otherAdmin, "public.migration_rollback_chunk($1,'Wrong file exported',10)", [id])).rejects.toThrow(/Import not found/);
    await rollbackAll(admin, id);
    const r = await rowsOf(id);
    expect(r.map((x) => x.status)).toEqual(["rolled_back", "kept", "kept", "rolled_back"]);
    expect(r[1].note).toMatch(/Changed after the import/);
    expect(r[2].note).toMatch(/In use \(employee_qualifications\)/);
    const left = (await db.query<{ source_reference: string }>("select source_reference from public.employees where source_batch_id = $1 order by 1", [id])).rows;
    expect(left.map((x) => x.source_reference)).toEqual(["R2", "R3"]);
    const b = (await as<{ status: string; rolled_back_count: number; kept_count: number; rollback_reason: string }>(admin,
      "select status, rolled_back_count, kept_count, rollback_reason from public.migration_batches where id = $1", [id]))[0];
    expect(b).toEqual({ status: "rolled_back", rolled_back_count: 2, kept_count: 2, rollback_reason: "Wrong file exported from the old system" });
    // Rolling back again changes nothing.
    await expect(call(admin, "public.migration_rollback_chunk($1,'Wrong file exported again',10)", [id])).rejects.toThrow(/rolled back, so that step/);
  });
});

describe("participants", () => {
  it("needs a real date of birth and treats the NDIS number as unique", async () => {
    await db.query("insert into public.participants (organisation_id, first_name, last_name, date_of_birth, ndis_number) values ($1,'Pat','Old','1980-01-01','430000001')", [org]);
    const id = await stage(admin, "participants", ["First", "Last", "DOB", "NDIS"], [
      ["Pia", "New", "01/02/1990", "430 000 002"],
      ["Pat", "Same", "1985-05-05", "430000001"],
      ["Fut", "Ure", "01/01/2999", ""],
      ["No", "Dob", "", ""],
      ["Pia", "New", "1990-02-01", "430000003"],
    ]);
    await validate(admin, id, {
      first_name: { column: 0, method: "manual", confidence: 1, confirmed: true },
      last_name: { column: 1, method: "manual", confidence: 1, confirmed: true },
      date_of_birth: { column: 2, method: "manual", confidence: 1, confirmed: true },
      ndis_number: { column: 3, method: "manual", confidence: 1, confirmed: true },
    });
    const r = await rowsOf(id);
    expect(r[0]).toMatchObject({ status: "valid" });
    expect(r[0].mapped.ndis_number).toBe("430000002");
    expect(r[1]).toMatchObject({ status: "duplicate", duplicate_kind: "hard", duplicate_reason: "Same NDIS number as an existing participant" });
    expect(r[2].errors[0].message).toMatch(/out of range|future/);
    expect(r[3].errors).toEqual([{ field: "date_of_birth", message: "Required" }]);
    expect(r[4]).toMatchObject({ status: "duplicate", duplicate_kind: "soft", duplicate_reason: "Same name and date of birth as row 1" });
    await importAll(admin, id);
    expect((await db.query("select 1 from public.participants where source_batch_id = $1", [id])).rows).toHaveLength(1);
  });
});

describe("templates and retention", () => {
  it("saves mappings by column heading, replaces by name and deletes", async () => {
    const t = await call<string>(admin, "public.migration_save_template($1,'employees','Old HR system',$2)", [org, JSON.stringify({ first_name: "Given Name", last_name: "Surname" })]);
    const t2 = await call<string>(admin, "public.migration_save_template($1,'employees','old hr system ',$2)", [org, JSON.stringify({ first_name: "First" })]);
    expect(t2).toBe(t);
    await expect(call(admin, "public.migration_save_template($1,'employees','Bad',$2)", [org, JSON.stringify({ salary: "Pay" })])).rejects.toThrow(/Invalid template/);
    await expect(call(coord, "public.migration_delete_template($1)", [t])).rejects.toThrow(/Template not found/);
    await call(admin, "public.migration_delete_template($1)", [t]);
    expect(await as(admin, "select 1 from public.migration_templates")).toHaveLength(0);
  });

  it("purges staged cell values after the retention period, keeping counts and record IDs", async () => {
    const id = (await as<{ id: string }>(admin, "select id from public.migration_batches where status = 'imported' and entity = 'participants'"))[0].id;
    await db.query("update public.migration_batches set retain_until = now() - interval '1 day' where id = $1", [id]);
    await db.query("select private.migration_purge()");
    const r = await as<{ raw: unknown; created_record_id: string | null }>(admin, "select raw, created_record_id from public.migration_rows where batch_id = $1 order by row_number", [id]);
    expect(r.every((x) => x.raw === null)).toBe(true);
    expect(r[0].created_record_id).toMatch(/-/);
    await expect(asUser(db, admin, (tx) => tx.query("select private.migration_purge()"))).rejects.toThrow(/permission denied/);
  });
});
