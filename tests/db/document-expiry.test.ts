/**
 * 1.1.6 Document expiry: dashboard rows, reminders and rostering checks.
 * Documents are inserted directly (as the platform owner) to set up states;
 * every read and action is done as a signed-in user.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, hm: string, worker: string, otherAdmin: string;
let org: string, houseA: string, houseB: string;
let empA: string, empB: string;
let cScreen: string, cFirstAid: string, cPolice: string, cOther: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
// Days relative to "today" in the organisation's time zone, as the database counts them
// (a UTC date is a day behind Melbourne for part of every day).
const day = (offset: number) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
type Row = { employee_id: string; category_id: string; document_id: string | null; state: string; days_left: number | null };
const rows = (user: string, o = org) => as<Row>(user, "select * from public.document_compliance($1)", [o]);

async function doc(emp: string, cat: string, status: string, expires: string | null, extra: { replaces?: string } = {}) {
  return (
    await one<{ id: string }>(
      db,
      `insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type, size_bytes, status, expires_on, replaces_id, version)
       values ($1,$2,$3,$4,'f.pdf','application/pdf',100,$5,$6,$7, case when $7::uuid is null then 1 else 2 end) returning id`,
      [org, emp, cat, `${org}/${emp}/${crypto.randomUUID()}.pdf`, status, expires, extra.replaces ?? null],
    )
  ).id;
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@x.test");
  coord = await createUser(db, "coord@x.test");
  hm = await createUser(db, "hm@x.test");
  worker = await createUser(db, "worker@x.test");
  otherAdmin = await createUser(db, "admin@y.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Expiry Care", "45645645645")])).id);
  await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other Org", "65465465465")])).id);
  const role = async (key: string) => (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [org, key])).id;
  const member = async (u: string, r: string, key: string) =>
    (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4) returning id", [org, u, r, await role(key)])).id;
  await member(coord, "coordinator", "coordinator");
  const mHm = await member(hm, "coordinator", "coordinator");
  await member(worker, "support_worker", "support_worker");
  const loc = async (n: string) => (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home') returning id", [org, n])).id;
  houseA = await loc("House A");
  houseB = await loc("House B");
  const emp = async (n: string, user: string | null, l: string) => {
    const id = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id, ndis_screening_status) values ($1,$2,'E',$3,'cleared') returning id", [org, n, user])).id;
    await db.query("insert into public.employee_locations (organisation_id, employee_id, location_id) values ($1,$2,$3)", [org, id, l]);
    await db.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) select $1, $2, d, '00:00', '00:00' from generate_series(0,6) d", [org, id]);
    return id;
  };
  empA = await emp("Avery", worker, houseA);
  empB = await emp("Blake", null, houseB);
  await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));
  const cat = async (n: string) => (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 and name = $2", [org, n])).id;
  cScreen = await cat("NDIS Worker Screening Check"); // required by default
  cFirstAid = await cat("First aid certificate"); // counts as first_aid
  cPolice = await cat("National police check"); // restricted
  cOther = await cat("Other");
});

describe("document_compliance", () => {
  it("reports missing, valid, expiring, expired and waiting documents", async () => {
    await doc(empA, cScreen, "approved", day(400));
    await doc(empA, cFirstAid, "approved", day(10)); // within 30 days
    await doc(empA, cOther, "approved", day(-3));
    await doc(empA, cPolice, "submitted", null);
    const r = await rows(admin);
    const state = (emp: string, cat: string) => r.filter((x) => x.employee_id === emp && x.category_id === cat).map((x) => x.state);
    expect(state(empA, cScreen)).toEqual(["valid"]);
    expect(state(empA, cFirstAid)).toEqual(["expiring"]);
    expect(r.find((x) => x.category_id === cFirstAid)?.days_left).toBe(10);
    expect(state(empA, cOther)).toEqual(["expired"]);
    expect(state(empA, cPolice)).toEqual(["submitted"]);
    expect(state(empB, cScreen)).toEqual(["missing"]); // required, nothing uploaded
  });

  it("only shows what the caller may see", async () => {
    // Coordinators cannot see restricted categories.
    expect((await rows(coord)).some((x) => x.category_id === cPolice)).toBe(false);
    // Location-limited managers only see employees at their locations.
    expect(new Set((await rows(hm)).map((x) => x.employee_id))).toEqual(new Set([empA]));
    // Workers and other organisations see nothing.
    expect(await rows(worker)).toEqual([]);
    expect(await rows(otherAdmin)).toEqual([]);
  });

  it("hides an expired document once a later one is approved", async () => {
    const old = await doc(empB, cOther, "approved", day(-20));
    expect((await rows(admin)).some((x) => x.document_id === old)).toBe(true);
    await doc(empB, cOther, "approved", day(300));
    expect((await rows(admin)).some((x) => x.document_id === old)).toBe(false);
  });
});

describe("reminders", () => {
  it("are sent once when a document is expiring and once when it has expired", async () => {
    const run = async () => (await one<{ n: number }>(db, "select private.send_document_reminders() as n")).n;
    const count = async (type: string, user: string) =>
      (await one<{ n: number }>(db, "select count(*)::int n from public.notifications where type = $1 and recipient_user_id = $2", [type, user])).n;
    const sent = await run();
    expect(sent).toBeGreaterThanOrEqual(2); // first aid (expiring) and Other (expired)
    expect(await count("document_expiring", worker)).toBe(1);
    expect(await count("document_expired", worker)).toBe(1);
    expect(await count("document_expiring", admin)).toBeGreaterThanOrEqual(1);
    expect(await run()).toBe(0); // nothing new
    // When the expiring one passes its date, the expired reminder follows.
    await db.query("update public.employee_documents set expires_on = $2 where category_id = $1 and employee_id = $3", [cFirstAid, day(-1), empA]);
    expect(await run()).toBe(1);
    expect(await count("document_expired", worker)).toBe(2);
  });

  it("cannot be triggered by users", async () => {
    await expect(asUser(db, admin, (tx) => tx.query("select private.send_document_reminders()"))).rejects.toThrow(/permission denied/);
  });
});

describe("rostering checks", () => {
  let shift: string;
  beforeAll(async () => {
    const st = (await one<{ id: string }>(db, "select id from public.support_types where organisation_id = $1 order by sort_order limit 1", [org])).id;
    await db.query("insert into public.support_type_requirements (organisation_id, support_type_id, kind) values ($1,$2,'first_aid')", [org, st]);
    shift = (
      await one<{ id: string }>(db,
        "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, support_type_id, service_location_id) select $1, 'S', category, 'open', now() + interval '5 days', now() + interval '5 days 4 hours', id, $3 from public.support_types where id = $2 returning id",
        [org, st, houseA])
    ).id;
  });
  const codes = async (emp: string) =>
    (await as<{ c: { code: string }[] }>(admin, "select public.get_shift_conflicts($1,$2) as c", [shift, emp]))[0].c.map((x) => x.code);

  it("an approved document counts as the support type's credential", async () => {
    // Blake has no first aid record or document.
    expect(await codes(empB)).toContain("missing_credential");
    await doc(empB, cFirstAid, "approved", day(200));
    expect(await codes(empB)).not.toContain("missing_credential");
    // An expired one does not.
    await db.query("update public.employee_documents set expires_on = $2 where category_id = $1 and employee_id = $3", [cFirstAid, day(2), empB]);
    expect(await codes(empB)).toContain("missing_credential");
  });

  it("categories set to block rostering raise a conflict when missing or expired", async () => {
    expect(await codes(empB)).not.toContain("document_missing"); // off by default
    await asUser(db, admin, (tx) => tx.query("select public.save_document_category($1,$2)", [org, { id: cScreen, name: "NDIS Worker Screening Check", expiry_rule: "required", required: true, blocks_rostering: true }]));
    expect(await codes(empB)).toContain("document_missing");
    const d = await doc(empB, cScreen, "approved", day(3)); // expires before the shift (in 5 days)
    expect(await codes(empB)).toContain("document_expired");
    await db.query("update public.employee_documents set expires_on = $2 where id = $1", [d, day(400)]);
    const c = await codes(empB);
    expect(c).not.toContain("document_expired");
    expect(c).not.toContain("document_missing");
    // A document only waiting for review does not count.
    const p = await doc(empA, cScreen, "submitted", day(400));
    await db.query("update public.employee_documents set status = 'superseded' where employee_id = $1 and category_id = $2 and id <> $3", [empA, cScreen, p]);
    expect(await codes(empA)).toContain("document_missing");
  });
});
