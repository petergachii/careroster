import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, emp: string, emp2: string, shift: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@a.test");
  coord = await createUser(db, "coord@a.test");
  worker = await createUser(db, "worker@a.test");
  worker2 = await createUser(db, "worker2@a.test");
  adminB = await createUser(db, "admin@b.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id);
  await asUser(db, adminB, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("Provider B", "22222222222")]));
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Wes','W','cleared','2030-01-01') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Oli','O','cleared','2030-01-01') returning id", [org, worker2])).id;
  });
  // A shift 3 days out; worker assigned by admin override (no availability recorded).
  shift = await asUser(db, coord, async (tx) =>
    (await one<{ id: string }>(tx,
      "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Future','other','open', now() + interval '3 days', now() + interval '3 days 2 hours') returning id", [org])).id);
  await asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'assign','No availability recorded yet')", [shift, emp]));
}, 60_000);

describe("upcoming conflicts", () => {
  it("does not repeat conflicts an administrator already overrode", async () => {
    const r = await asUser(db, coord, (tx) => tx.query("select * from public.upcoming_conflicts($1, 14)", [org]));
    expect(r.rows).toHaveLength(0);
  });

  it("reports new conflicts, e.g. leave approved after allocation", async () => {
    await asUser(db, coord, (tx) =>
      tx.query("insert into public.employee_unavailability (organisation_id, employee_id, kind, starts_at, ends_at, status) values ($1,$2,'leave', now() + interval '2 days', now() + interval '5 days','approved')", [org, emp]),
    );
    const r = await asUser(db, coord, (tx) => tx.query<{ employee_name: string; conflicts: { code: string }[] }>("select * from public.upcoming_conflicts($1, 14)", [org]));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].employee_name).toBe("Wes W");
    expect(r.rows[0].conflicts.map((c) => c.code)).toEqual(["unavailable"]);
  });

  it("is only available to managers of the organisation", async () => {
    await expect(asUser(db, worker, (tx) => tx.query("select * from public.upcoming_conflicts($1)", [org]))).rejects.toThrow(/permission/);
    await expect(asUser(db, adminB, (tx) => tx.query("select * from public.upcoming_conflicts($1)", [org]))).rejects.toThrow(/permission/);
  });
});

describe("notifications", () => {
  it("recipients can mark their own notifications read, but cannot alter them or read others'", async () => {
    // The assignment above notified the worker.
    const n = await asUser(db, worker, (tx) => tx.query<{ id: string }>("select id from public.notifications"));
    expect(n.rows.length).toBeGreaterThan(0);
    expect((await asUser(db, worker2, (tx) => tx.query("select * from public.notifications"))).rows).toHaveLength(0);

    await expect(
      asUser(db, worker, (tx) => tx.query("update public.notifications set title = 'changed' where id = $1", [n.rows[0].id])),
    ).rejects.toThrow(/permission denied/);
    const other = await asUser(db, worker2, (tx) => tx.query("update public.notifications set read_at = now() where id = $1", [n.rows[0].id]));
    expect(other.affectedRows).toBe(0);

    const count = await asUser(db, worker, async (tx) => (await one<{ n: number }>(tx, "select public.mark_notifications_read($1) as n", [org])).n);
    expect(count).toBe(n.rows.length);
    const unread = await asUser(db, worker, (tx) => tx.query("select id from public.notifications where read_at is null"));
    expect(unread.rows).toHaveLength(0);
  });

  it("workers can respond to their own offer, and a second acceptance on an overlapping shift is refused", async () => {
    const s2 = await asUser(db, coord, async (tx) =>
      (await one<{ id: string }>(tx,
        "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Overlap','other','open', now() + interval '3 days 1 hour', now() + interval '3 days 3 hours') returning id", [org])).id);
    await asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'offer','Testing overlap acceptance')", [s2, emp]));
    const a = await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1", [s2]);
    await expect(asUser(db, worker, (tx) => tx.query("select public.respond_to_shift_offer($1, true)", [a.id]))).rejects.toThrow(/already have a shift/);
    await asUser(db, worker, (tx) => tx.query("select public.respond_to_shift_offer($1, false, 'Already working')", [a.id]));
    const row = await one<{ status: string; decline_reason: string }>(db, "select status, decline_reason from public.shift_assignments where id = $1", [a.id]);
    expect(row).toEqual({ status: "declined", decline_reason: "Already working" });
  });
});
