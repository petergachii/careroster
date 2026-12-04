/**
 * 1.1.5 Employee documents: categories, uploads, review, version history and
 * file access. Files are simulated by inserting storage.objects rows as the
 * signed-in user, which is what the Storage API does (with RLS applied).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, hm: string, otherAdmin: string;
let org: string, otherOrg: string;
let empW: string, empW2: string, empOther: string, houseA: string, houseB: string;
let cScreening: string, cPolice: string, cQual: string, cOther: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);

const inYears = (n: number) => `${new Date().getFullYear() + n}-06-30`;

/** Upload a file as `user` into the employee's folder; returns the path. */
async function upload(user: string, o: string, emp: string, ext = "pdf", mime = "application/pdf", size = 2048) {
  const path = `${o}/${emp}/${crypto.randomUUID()}.${ext}`;
  await asUser(db, user, (tx) =>
    tx.query("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('employee-documents', $1, $2, $3)", [
      path,
      user,
      JSON.stringify({ mimetype: mime, size }),
    ]),
  );
  return path;
}

async function draft(user: string, emp: string, cat: string, details: object = {}, opts: { replaces?: string; o?: string } = {}) {
  const path = await upload(user, opts.o ?? org, emp);
  const [r] = await as<{ id: string }>(user, "select public.create_employee_document($1,$2,$3,'scan.pdf',$4,$5) as id", [
    emp,
    cat,
    path,
    JSON.stringify(details),
    opts.replaces ?? null,
  ]);
  return { id: r.id, path };
}
const submit = async (user: string, id: string) =>
  (await as<{ s: string }>(user, "select public.submit_employee_document($1) as s", [id]))[0].s;
const status = async (id: string) => (await one<{ status: string }>(db, "select status from public.employee_documents where id = $1", [id])).status;
const visible = async (user: string) =>
  (await as<{ id: string }>(user, "select id from public.employee_documents")).map((r) => r.id);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@d.test");
  coord = await createUser(db, "coord@d.test");
  worker = await createUser(db, "worker@d.test", "Wren Worker");
  worker2 = await createUser(db, "worker2@d.test", "Wade Worker");
  hm = await createUser(db, "hm@d.test", "Hana House");
  otherAdmin = await createUser(db, "admin@o.test");
  org = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Doc Care", "12312312312")])).id,
  );
  otherOrg = await asUser(db, otherAdmin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other Docs", "32132132132")])).id,
  );
  const role = async (o: string, key: string) =>
    (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [o, key])).id;
  const member = async (o: string, u: string, r: string, key: string) =>
    (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4) returning id", [o, u, r, await role(o, key)])).id;
  await member(org, coord, "coordinator", "coordinator");
  await member(org, worker, "support_worker", "support_worker");
  await member(org, worker2, "support_worker", "support_worker");
  const mHm = await member(org, hm, "coordinator", "coordinator");

  const loc = async (name: string) =>
    (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home') returning id", [org, name])).id;
  houseA = await loc("House A");
  houseB = await loc("House B");
  const emp = async (o: string, first: string, user: string | null, l: string | null) => {
    const id = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id) values ($1,$2,'E',$3) returning id", [o, first, user])).id;
    if (l) await db.query("insert into public.employee_locations (organisation_id, employee_id, location_id) values ($1,$2,$3)", [o, id, l]);
    return id;
  };
  empW = await emp(org, "Wren", worker, houseA);
  empW2 = await emp(org, "Wade", worker2, houseB);
  empOther = await emp(otherOrg, "Olive", null, null);
  await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));

  const cat = async (name: string) =>
    (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 and name = $2", [org, name])).id;
  cScreening = await cat("NDIS Worker Screening Check");
  cPolice = await cat("National police check");
  cQual = await cat("Qualification");
  cOther = await cat("Other");
});

describe("categories", () => {
  it("are seeded for every organisation and readable by its members only", async () => {
    expect((await as(worker, "select id from public.document_categories")).length).toBe(12);
    expect((await as<{ organisation_id: string }>(otherAdmin, "select organisation_id from public.document_categories")).every((r) => r.organisation_id === otherOrg)).toBe(true);
  });

  it("only document managers can create or change them", async () => {
    const [r] = await as<{ id: string }>(admin, "select public.save_document_category($1,$2) as id", [
      org,
      { name: "Visa", expiry_rule: "required", restricted: true, employee_can_upload: true },
    ]);
    expect(r.id).toBeTruthy();
    await fails(coord, "select public.save_document_category($1,$2)", [org, { name: "Sneaky" }], /permission/);
    await fails(admin, "select public.save_document_category($1,$2)", [org, { name: "visa " }], /already exists/);
    await fails(otherAdmin, "select public.save_document_category($1,$2)", [org, { name: "Cross" }], /permission/);
    // Uploading needs viewing: turning viewing off turns uploading off.
    await as(admin, "select public.save_document_category($1,$2)", [org, { id: r.id, name: "Visa", employee_can_view: false, employee_can_upload: true }]);
    expect((await one<{ u: boolean }>(db, "select employee_can_upload u from public.document_categories where id = $1", [r.id])).u).toBe(false);
  });

  it("cannot be written directly", async () => {
    await fails(admin, "update public.document_categories set restricted = false where id = $1", [cPolice]);
    expect((await one<{ r: boolean }>(db, "select restricted r from public.document_categories where id = $1", [cPolice])).r).toBe(true);
  });
});

describe("uploading and submitting", () => {
  it("a worker uploads their own document; it is a private draft until submitted", async () => {
    const d = await draft(worker, empW, cScreening, { expires_on: inYears(2), reference_number: "NWS123" });
    expect(await status(d.id)).toBe("draft");
    expect(await visible(coord)).not.toContain(d.id);
    expect(await visible(worker)).toContain(d.id);
    expect(await submit(worker, d.id)).toBe("submitted");
    expect(await visible(coord)).toContain(d.id);
    // Reviewers are told.
    const n = await one<{ n: number }>(db, "select count(*)::int n from public.notifications where type = 'document_submitted' and entity_id = $1", [d.id]);
    expect(n.n).toBeGreaterThanOrEqual(2); // admin and coordinator
  });

  it("checks expiry rules for the category", async () => {
    const noExpiry = await draft(worker, empW, cScreening);
    await fails(worker, "select public.submit_employee_document($1)", [noExpiry.id], /expiry date/);
    await fails(worker, "select public.update_document_draft($1,$2)", [noExpiry.id, { expires_on: "2020-01-01", issued_on: "2021-01-01" }], /on or after/);
    await as(worker, "select public.update_document_draft($1,$2)", [noExpiry.id, { expires_on: "2020-01-01" }]);
    await fails(worker, "select public.submit_employee_document($1)", [noExpiry.id], /already expired/);
    // No-expiry categories drop an expiry date.
    const q = await draft(worker, empW, cQual, { expires_on: inYears(1) });
    expect((await one<{ e: string | null }>(db, "select expires_on e from public.employee_documents where id = $1", [q.id])).e).toBeNull();
  });

  it("only accepts the caller's own uploads of an allowed type and size", async () => {
    // Someone else's file.
    const other = await upload(worker2, org, empW2);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf')", [empW, cOther, other], /Upload not found/);
    // Type does not match the extension.
    const fake = await upload(worker, org, empW, "pdf", "image/png");
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf')", [empW, cOther, fake], /PDF, PNG or JPG/);
    // Too big.
    const big = await upload(worker, org, empW, "pdf", "application/pdf", 10485761);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf')", [empW, cOther, big], /10 MB/);
    // Same file twice.
    const d = await draft(worker, empW, cOther);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf')", [empW, cOther, d.path], /already attached/);
  });

  it("storage only accepts files in folders the caller may upload to", async () => {
    // A worker cannot put files in a colleague's folder or another organisation's.
    await expect(upload(worker, org, empW2)).rejects.toThrow();
    await expect(upload(worker, otherOrg, empOther)).rejects.toThrow();
    // Odd names are refused.
    await expect(
      asUser(db, worker, (tx) =>
        tx.query("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('employee-documents', $1, $2, '{}')", [`${org}/${empW}/evil.exe`, worker]),
      ),
    ).rejects.toThrow();
    // Managers with upload permission can, within their locations.
    await upload(coord, org, empW2);
    await expect(upload(hm, org, empW2)).rejects.toThrow(); // House B is outside House A
    await upload(hm, org, empW);
  });

  it("files are never overwritten and in-use files cannot be removed", async () => {
    const d = await draft(worker, empW, cOther);
    await submit(worker, d.id);
    const upd = await as(worker, "update storage.objects set metadata = '{}' where name = $1 returning id", [d.path]);
    expect(upd).toHaveLength(0);
    const del = await as(worker, "delete from storage.objects where name = $1 returning id", [d.path]);
    expect(del).toHaveLength(0);
    // An abandoned draft's file can be removed by its uploader.
    const gone = await draft(worker, empW, cOther);
    const [p] = await as<{ p: string }>(worker, "select public.delete_document_draft($1) as p", [gone.id]);
    expect(p.p).toBe(gone.path);
    expect(await as(worker, "delete from storage.objects where name = $1 returning id", [gone.path])).toHaveLength(1);
  });

  it("files are only readable through a visible document", async () => {
    const d = await draft(worker, empW, cOther);
    await submit(worker, d.id);
    const read = (u: string) => as(u, "select name from storage.objects where name = $1", [d.path]);
    expect(await read(worker)).toHaveLength(1);
    expect(await read(coord)).toHaveLength(1);
    expect(await read(worker2)).toHaveLength(0);
    expect(await read(otherAdmin)).toHaveLength(0);
  });

  it("respects categories employees cannot upload to, and manager uploads are approved and announced", async () => {
    await as(admin, "select public.save_document_category($1,$2)", [org, { id: cOther, name: "Other", employee_can_upload: false }]);
    const path = await upload(worker, org, empW);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf')", [empW, cOther, path], /added by your organisation/);
    const d = await draft(admin, empW, cOther);
    expect(await submit(admin, d.id)).toBe("approved");
    const n = await one<{ n: number }>(db, "select count(*)::int n from public.notifications where type = 'document_added' and recipient_user_id = $1 and entity_id = $2", [worker, d.id]);
    expect(n.n).toBe(1);
    await as(admin, "select public.save_document_category($1,$2)", [org, { id: cOther, name: "Other", employee_can_upload: true }]);
  });
});

describe("who can see documents", () => {
  it("restricted categories need the restricted permission", async () => {
    const d = await draft(worker, empW, cPolice);
    await submit(worker, d.id);
    expect(await visible(worker)).toContain(d.id);
    expect(await visible(admin)).toContain(d.id);
    expect(await visible(coord)).not.toContain(d.id);
    await fails(coord, "select public.review_employee_document($1,'approve')", [d.id], /not found/);
  });

  it("location-limited managers see only their locations' employees; other organisations see nothing", async () => {
    const a = await draft(worker, empW, cOther);
    await submit(worker, a.id);
    const b = await draft(worker2, empW2, cOther);
    await submit(worker2, b.id);
    const hmSees = await visible(hm);
    expect(hmSees).toContain(a.id);
    expect(hmSees).not.toContain(b.id);
    expect(await visible(otherAdmin)).toHaveLength(0);
    expect(await visible(worker2)).not.toContain(a.id);
  });

  it("hidden categories are not shown to the employee", async () => {
    const [r] = await as<{ id: string }>(admin, "select public.save_document_category($1,$2) as id", [
      org,
      { name: "Reference checks", employee_can_view: false, employee_can_upload: false, expiry_rule: "none" },
    ]);
    const d = await draft(admin, empW, r.id);
    await submit(admin, d.id);
    expect(await visible(worker)).not.toContain(d.id);
    expect(await visible(admin)).toContain(d.id);
  });

  it("documents cannot be written directly", async () => {
    const d = await draft(worker, empW, cOther);
    await submit(worker, d.id);
    await fails(worker, "insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type, size_bytes, status) values ($1,$2,$3,'x','x','application/pdf',1,'approved')", [org, empW, cOther]);
    await fails(admin, "update public.employee_documents set status = 'approved' where id = $1", [d.id], /permission denied/);
    expect(await status(d.id)).toBe("submitted");
  });
});

describe("review and versions", () => {
  it("reviewers approve or reject with a reason; workers cannot review", async () => {
    const d = await draft(worker, empW, cScreening, { expires_on: inYears(3) });
    await submit(worker, d.id);
    await fails(worker, "select public.review_employee_document($1,'approve')", [d.id], /not found/);
    await as(coord, "select public.review_employee_document($1,'start_review')", [d.id]);
    expect(await status(d.id)).toBe("under_review");
    await fails(coord, "select public.review_employee_document($1,'reject','no')", [d.id], /reason/);
    await as(coord, "select public.review_employee_document($1,'reject','Photo is blurry')", [d.id]);
    expect(await status(d.id)).toBe("rejected");
    await fails(coord, "select public.review_employee_document($1,'approve')", [d.id], /Only submitted/);
    const n = await one<{ n: number }>(db, "select count(*)::int n from public.notifications where type = 'document_rejected' and recipient_user_id = $1 and entity_id = $2", [worker, d.id]);
    expect(n.n).toBe(1);
  });

  it("nobody reviews their own documents unless they are an administrator", async () => {
    const coordEmp = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id) values ($1,'Cory','C',$2) returning id", [org, coord])).id;
    const d = await draft(coord, coordEmp, cOther);
    expect(await submit(coord, d.id)).toBe("submitted"); // not auto-approved for themselves
    await fails(coord, "select public.review_employee_document($1,'approve')", [d.id], /Someone else/);
    await as(admin, "select public.review_employee_document($1,'approve')", [d.id]);
    expect(await status(d.id)).toBe("approved");
  });

  it("a replacement is a new version; the old one is superseded only once it is approved", async () => {
    const v1 = await draft(worker, empW, cScreening, { expires_on: inYears(1) });
    await submit(worker, v1.id);
    await as(coord, "select public.review_employee_document($1,'approve')", [v1.id]);
    await as(coord, "select public.review_employee_document($1,'request_replacement','Card has been renewed')", [v1.id]);

    const v2 = await draft(worker, empW, cScreening, { expires_on: inYears(5) }, { replaces: v1.id });
    // Only one replacement at a time.
    const extra = await upload(worker, org, empW);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf',$4,$5)", [empW, cScreening, extra, JSON.stringify({ expires_on: inYears(5) }), v1.id], /already waiting/);
    await submit(worker, v2.id);
    expect(await status(v1.id)).toBe("approved"); // still valid while the new one is reviewed
    await as(coord, "select public.review_employee_document($1,'approve')", [v2.id]);
    expect(await status(v1.id)).toBe("superseded");
    const row = await one<{ version: number; superseded_by_id: string }>(db, "select (select version from public.employee_documents where id = $2) version, superseded_by_id from public.employee_documents where id = $1", [v1.id, v2.id]);
    expect(row.version).toBe(2);
    expect(row.superseded_by_id).toBe(v2.id);
    // The old file is kept and still readable.
    expect(await as(worker, "select name from storage.objects where name = $1", [v1.path])).toHaveLength(1);
    // History.
    const events = (await as<{ action: string }>(worker, "select action from public.employee_document_events where document_id = $1 order by created_at, action", [v1.id])).map((r) => r.action);
    expect(events).toEqual(expect.arrayContaining(["uploaded", "submitted", "approved", "replacement_requested", "superseded"]));
  });

  it("only documents of the same employee and category can be replaced", async () => {
    const v1 = await draft(worker, empW, cQual);
    await submit(worker, v1.id);
    const path = await upload(worker, org, empW);
    await fails(worker, "select public.create_employee_document($1,$2,$3,'x.pdf','{}',$4)", [empW, cOther, path, v1.id], /being replaced/);
  });
});
