import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, other: string;
let org: string, emp: string, otherEmp: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@a.test");
  coord = await createUser(db, "coord@a.test");
  worker = await createUser(db, "worker@a.test");
  other = await createUser(db, "other@a.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id);
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, other]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name) values ($1,$2,'Wes','W') returning id", [org, worker])).id;
    otherEmp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name) values ($1,$2,'Oli','O') returning id", [org, other])).id;
  });
}, 60_000);

const addUnavail = (as: string, employee: string, kind: string) =>
  asUser(db, as, async (tx) =>
    (await one<{ id: string; status: string }>(tx,
      "insert into public.employee_unavailability (organisation_id, employee_id, kind, starts_at, ends_at) values ($1,$2,$3, now() + interval '10 days', now() + interval '11 days') returning id, status",
      [org, employee, kind])),
  );

describe("availability", () => {
  it("workers manage their own weekly availability but not anyone else's", async () => {
    await asUser(db, worker, (tx) => tx.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) values ($1,$2,1,'09:00','17:00')", [org, emp]));
    await expect(
      asUser(db, worker, (tx) => tx.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) values ($1,$2,1,'09:00','17:00')", [org, otherEmp])),
    ).rejects.toThrow(/row-level security/);
    const rows = await asUser(db, other, (tx) => tx.query("select * from public.employee_availability"));
    expect(rows.rows).toHaveLength(0);
  });

  it("unavailable dates are approved automatically and the worker can remove them", async () => {
    const u = await addUnavail(worker, emp, "unavailable");
    expect(u.status).toBe("approved");
    const del = await asUser(db, worker, (tx) => tx.query("delete from public.employee_unavailability where id = $1", [u.id]));
    expect(del.affectedRows).toBe(1);
  });

  it("leave stays pending until a manager approves it; approved leave can't be deleted by the worker", async () => {
    const l = await addUnavail(worker, emp, "leave");
    expect(l.status).toBe("pending");
    await asUser(db, coord, (tx) => tx.query("update public.employee_unavailability set status = 'approved' where id = $1", [l.id]));
    const row = await one<{ status: string; reviewed_by: string }>(db, "select status, reviewed_by from public.employee_unavailability where id = $1", [l.id]);
    expect(row).toEqual({ status: "approved", reviewed_by: coord });
    const del = await asUser(db, worker, (tx) => tx.query("delete from public.employee_unavailability where id = $1", [l.id]));
    expect(del.affectedRows).toBe(0);
    // Editing approved leave sends it back to pending.
    await asUser(db, worker, (tx) => tx.query("update public.employee_unavailability set reason = 'changed dates' where id = $1", [l.id]));
    expect((await one<{ status: string }>(db, "select status from public.employee_unavailability where id = $1", [l.id])).status).toBe("pending");
  });

  it("workers can't be allocated to a draft until it's published", async () => {
    const r = await asUser(db, coord, async (tx) =>
      (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1,$2) as r", [
        org,
        { title: "Draft", category: "other", status: "draft", date: "2027-02-01", start_time: "09:00", end_time: "10:00", participant_ids: [] },
      ])).r.shift_ids[0],
    );
    await expect(asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'assign','Testing')", [r, emp]))).rejects.toThrow(/Publish this shift/);
    await asUser(db, coord, (tx) => tx.query("update public.shifts set status = 'open' where id = $1", [r]));
    await asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'assign','Testing')", [r, emp]));
    expect((await one<{ status: string }>(db, "select status from public.shifts where id = $1", [r])).status).toBe("assigned");
  });
});
