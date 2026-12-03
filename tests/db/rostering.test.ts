/**
 * Rostering: shift creation in the organisation's time zone (including
 * recurring series across a daylight-saving change), the reschedule
 * conflict guard, removal of workers, worker suggestions and permissions.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, adminB: string;
let org: string, orgB: string, emp: string, participant: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const save = (as: string, o: string, p: Record<string, unknown>) =>
  asUser(db, as, async (tx) => (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1, $2) as r", [o, p])).r.shift_ids);
const local = (id: string) =>
  one<{ s: string; e: string }>(
    db,
    "select to_char(starts_at at time zone 'Australia/Melbourne','YYYY-MM-DD HH24:MI') s, to_char(ends_at at time zone 'Australia/Melbourne','YYYY-MM-DD HH24:MI') e from public.shifts where id = $1",
    [id],
  );
const base = (date: string, extra: Record<string, unknown> = {}) => ({
  title: "Community access",
  category: "community_access",
  status: "open",
  date,
  start_time: "10:00",
  end_time: "12:00",
  participant_ids: [participant],
  ...extra,
});

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@a.test");
  coord = await createUser(db, "coord@a.test");
  worker = await createUser(db, "worker@a.test");
  adminB = await createUser(db, "admin@b.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id);
  orgB = await asUser(db, adminB, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider B", "22222222222")])).id);
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker')", [org, coord, worker]);
    emp = (await one<{ id: string }>(tx,
      "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Wes','Worker','cleared','2030-01-01') returning id",
      [org, worker])).id;
    participant = (await one<{ id: string }>(tx,
      "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01') returning id", [org])).id;
    await tx.query("insert into public.participant_preferred_workers (organisation_id, participant_id, employee_id) values ($1,$2,$3)", [org, participant, emp]);
    // Mondays 09:00–17:00 local
    await tx.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) values ($1,$2,1,'09:00','17:00')", [org, emp]);
  });
}, 60_000);

describe("save_shift", () => {
  it("stores local times correctly in the organisation's time zone, including overnight shifts", async () => {
    const [id] = await save(coord, org, base("2027-01-11"));
    expect(await local(id)).toEqual({ s: "2027-01-11 10:00", e: "2027-01-11 12:00" });
    const [night] = await save(coord, org, base("2027-01-11", { start_time: "22:00", end_time: "07:00", category: "sleepover" }));
    expect(await local(night)).toEqual({ s: "2027-01-11 22:00", e: "2027-01-12 07:00" });
  });

  it("creates weekly series on the chosen weekdays, keeping local time across the April daylight-saving change", async () => {
    const ids = await save(coord, org, base("2027-03-29", { recurrence: { frequency: "weekly", by_weekday: [1, 3], until: "2027-04-14" } }));
    const rows = await Promise.all(ids.map(local));
    expect(rows.map((r) => r.s)).toEqual([
      "2027-03-29 10:00",
      "2027-03-31 10:00",
      "2027-04-05 10:00", // after DST ends on 4 April
      "2027-04-07 10:00",
      "2027-04-12 10:00",
      "2027-04-14 10:00",
    ]);
    const rec = await one<{ n: number }>(db, "select count(distinct recurrence_id)::int n from public.shifts where id = any($1)", [ids]);
    expect(rec.n).toBe(1);
  });

  it("supports fortnightly series and a fixed number of shifts", async () => {
    const ids = await save(coord, org, base("2027-02-01", { recurrence: { frequency: "fortnightly", by_weekday: [1], count: 3 } }));
    expect((await Promise.all(ids.map(local))).map((r) => r.s.slice(0, 10))).toEqual(["2027-02-01", "2027-02-15", "2027-03-01"]);
  });

  it("is limited to managers of the organisation", async () => {
    await expect(save(worker, org, base("2027-01-12"))).rejects.toThrow(/permission/);
    await expect(save(adminB, org, base("2027-01-12"))).rejects.toThrow(/permission/);
    await expect(save(adminB, orgB, base("2027-01-12"))).rejects.toThrow(/archived or not found/); // A's participant
  });
});

describe("moving staffed shifts", () => {
  let shift: string;
  beforeAll(async () => {
    [shift] = await save(coord, org, base("2027-01-18")); // Monday 10–12, inside availability
    await asUser(db, coord, (tx) => tx.query("select public.assign_worker($1,$2,'assign')", [shift, emp]));
  });

  it("blocks a move that creates a conflict — from the calendar or a direct update", async () => {
    await expect(
      asUser(db, coord, (tx) => tx.query("select public.reschedule_shift($1,'2027-01-18 16:00','2027-01-18 18:00')", [shift])),
    ).rejects.toThrow(/SCHEDULING_CONFLICT/);
    await expect(
      asUser(db, coord, (tx) =>
        tx.query("update public.shifts set starts_at = starts_at + interval '6 hours', ends_at = ends_at + interval '6 hours' where id = $1", [shift]),
      ),
    ).rejects.toThrow(/SCHEDULING_CONFLICT/);
    expect(await local(shift)).toEqual({ s: "2027-01-18 10:00", e: "2027-01-18 12:00" });
  });

  it("allows a move without new conflicts", async () => {
    await asUser(db, coord, (tx) => tx.query("select public.reschedule_shift($1,'2027-01-18 13:00','2027-01-18 15:00')", [shift]));
    expect(await local(shift)).toEqual({ s: "2027-01-18 13:00", e: "2027-01-18 15:00" });
  });

  it("only administrators can override, and the override is recorded on the allocation", async () => {
    await expect(
      asUser(db, coord, (tx) => tx.query("select public.reschedule_shift($1,'2027-01-18 16:00','2027-01-18 18:00','Family request')", [shift])),
    ).rejects.toThrow(/OVERRIDE_NOT_PERMITTED/);
    await asUser(db, admin, (tx) => tx.query("select public.reschedule_shift($1,'2027-01-18 16:00','2027-01-18 18:00','Family request')", [shift]));
    const a = await one<{ override_reason: string; conflicts: { code: string }[] }>(db, "select override_reason, conflicts from public.shift_assignments where shift_id = $1", [shift]);
    expect(a.override_reason).toMatch(/Family request/);
    expect(a.conflicts.map((c) => c.code)).toContain("outside_availability");
    // Moving again within the overridden situation doesn't need another override.
    await asUser(db, coord, (tx) => tx.query("select public.reschedule_shift($1,'2027-01-18 16:30','2027-01-18 18:30')", [shift]));
  });

  it("removing a worker keeps history and notifies them", async () => {
    const a = await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1", [shift]);
    await asUser(db, coord, (tx) => tx.query("select public.remove_assignment($1, 'Swapped worker')", [a.id]));
    const row = await one<{ status: string }>(db, "select status from public.shift_assignments where id = $1", [a.id]);
    expect(row.status).toBe("cancelled");
    const n = await asUser(db, worker, (tx) => tx.query<{ title: string }>("select title from public.notifications where entity_id = $1", [shift]));
    expect(n.rows.map((r) => r.title)).toContain("You have been removed from a shift");
    const s = await one<{ status: string }>(db, "select status from public.shifts where id = $1", [shift]);
    expect(s.status).toBe("open");
  });
});

describe("suggestions and deletion", () => {
  it("suggests the preferred worker first, with conflicts, to managers only", async () => {
    const [shift] = await save(coord, org, base("2027-01-25"));
    const rows = await asUser(db, coord, (tx) => tx.query<{ full_name: string; preferred: boolean; conflicts: unknown[] }>("select * from public.suggest_workers($1)", [shift]));
    expect(rows.rows[0]).toMatchObject({ full_name: "Wes Worker", preferred: true });
    expect(rows.rows[0].conflicts).toEqual([]);
    await expect(asUser(db, worker, (tx) => tx.query("select * from public.suggest_workers($1)", [shift]))).rejects.toThrow(/not found/);
    await expect(asUser(db, adminB, (tx) => tx.query("select * from public.suggest_workers($1)", [shift]))).rejects.toThrow(/not found/);
  });

  it("only draft shifts can be deleted", async () => {
    const [open] = await save(coord, org, base("2027-01-26"));
    const [draft] = await save(coord, org, base("2027-01-26", { status: "draft" }));
    const r1 = await asUser(db, coord, (tx) => tx.query("delete from public.shifts where id = $1", [open]));
    const r2 = await asUser(db, coord, (tx) => tx.query("delete from public.shifts where id = $1", [draft]));
    expect(r1.affectedRows).toBe(0);
    expect(r2.affectedRows).toBe(1);
  });

  it("publishing a draft through an edit opens it", async () => {
    const [draft] = await save(coord, org, base("2027-01-27", { status: "draft" }));
    await save(coord, org, base("2027-01-27", { id: draft, status: "open", title: "Updated" }));
    const s = await one<{ status: string; title: string }>(db, "select status, title from public.shifts where id = $1", [draft]);
    expect(s).toEqual({ status: "open", title: "Updated" });
  });
});
