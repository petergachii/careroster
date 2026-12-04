/**
 * 1.1.8 House roster: recurring patterns through the existing shift engine.
 * Follows the requirements' acceptance scenario: one house, four regular
 * workers with recurring patterns, preview, publish, unfilled shifts, changes,
 * relief cover, daylight saving.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, hm: string, workerUser: string, otherAdmin: string;
let org: string, house: string, otherHouse: string;
let wA: string, wB: string, wC: string, wD: string, wRelief: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);
type Published = { created: number; assigned: number; left_open: string[]; recurrence_id: string; first_shift_id: string };
const publish = async (user: string, p: object) =>
  (await as<{ r: Published }>(user, "select public.publish_house_pattern($1) as r", [p]))[0].r;
const preview = (user: string, p: object) =>
  as<{ on_date: Date | string; starts_at: string; ends_at: string; conflicts: { code: string }[] }>(user, "select * from public.preview_house_pattern($1)", [p]);
const ymd = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const local = (iso: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const notifs = async (empUser: string | null, type: string) =>
  empUser ? (await one<{ n: number }>(db, "select count(*)::int n from public.notifications where recipient_user_id = $1 and type = $2", [empUser, type])).n : 0;

// Two weeks starting Monday 30 September 2030; Melbourne clocks go forward on Sunday 6 October.
const START = "2030-09-30";
const END = "2030-10-13";
const base = () => ({ location_id: house, starts_on: START, ends_on: END, frequency: "weekly" });

const users: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@r.test");
  coord = await createUser(db, "coord@r.test");
  hm = await createUser(db, "hm@r.test");
  workerUser = await createUser(db, "worker@r.test");
  otherAdmin = await createUser(db, "admin@o.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Roster Care", "11122233344")])).id);
  const otherOrg = await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other", "44433322211")])).id);
  const role = async (key: string) => (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [org, key])).id;
  const member = async (u: string, r: string, key: string) =>
    (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4) returning id", [org, u, r, await role(key)])).id;
  await member(coord, "coordinator", "coordinator");
  const mHm = await member(hm, "coordinator", "coordinator");
  await member(workerUser, "support_worker", "support_worker");
  house = (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,'House A','sil_home') returning id", [org])).id;
  otherHouse = (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,'House B','sil_home') returning id", [org])).id;
  void otherOrg;
  // Five workers, each with a login so notifications can be counted.
  const emp = async (n: string) => {
    const u = await createUser(db, `${n.toLowerCase()}@r.test`);
    await member(u, "support_worker", "support_worker");
    const id = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id, ndis_screening_status) values ($1,$2,'W',$3,'cleared') returning id", [org, n, u])).id;
    await db.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) select $1, $2, d, '00:00', '00:00' from generate_series(0,6) d", [org, id]);
    users[id] = u;
    return id;
  };
  wA = await emp("Ash");
  wB = await emp("Bea");
  wC = await emp("Cal");
  wD = await emp("Dee");
  wRelief = await emp("Rae");
  // Four regular workers on the house team.
  for (const w of [wA, wB, wC, wD]) {
    await asUser(db, coord, (tx) => tx.query("select public.save_house_assignment($1)", [{ location_id: house, employee_id: w, assignment_type: "regular", starts_on: "2030-01-01" }]));
  }
  await asUser(db, coord, (tx) => tx.query("select public.save_house_assignment($1)", [{ location_id: house, employee_id: wRelief, assignment_type: "relief", starts_on: "2030-01-01" }]));
  await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [house]]));
  // Cal has approved leave on Tuesday 8 October.
  await db.query("insert into public.employee_unavailability (organisation_id, employee_id, kind, status, starts_at, ends_at) values ($1,$2,'leave','approved', '2030-10-07 13:00Z', '2030-10-08 13:00Z')", [org, wC]);
});

describe("preview", () => {
  it("lists the dates and conflicts and writes nothing", async () => {
    const before = (await one<{ n: number }>(db, "select count(*)::int n from public.shifts")).n;
    const rows = await preview(coord, { ...base(), employee_id: wA, days: [1, 2, 3, 4, 5], start_time: "06:00", end_time: "14:00" });
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r.conflicts.length === 0)).toBe(true);
    expect((await one<{ n: number }>(db, "select count(*)::int n from public.shifts")).n).toBe(before);
    const cal = await preview(coord, { ...base(), employee_id: wC, days: [2, 4], start_time: "14:00", end_time: "22:00" });
    expect(cal.filter((r) => r.conflicts.length).map((r) => ymd(r.on_date))).toEqual(["2030-10-08"]);
  });

  it("refuses unbounded, past and over-long rosters", async () => {
    const p = { location_id: house, employee_id: wA, days: [1], start_time: "06:00", end_time: "14:00" };
    await expect(preview(coord, { ...p, starts_on: START })).rejects.toThrow(/end date/);
    await expect(preview(coord, { ...p, starts_on: "2020-01-06", ends_on: "2020-01-31" })).rejects.toThrow(/past/);
    await expect(preview(coord, { ...p, starts_on: START, ends_on: "2031-12-31" })).rejects.toThrow(/one year/);
    await expect(preview(coord, { ...p, starts_on: START, ends_on: END, days: [] })).rejects.toThrow(/at least one day/);
  });

  it("is limited by permission and location", async () => {
    const p = { ...base(), days: [1], start_time: "06:00", end_time: "14:00" };
    await expect(preview(workerUser, p)).rejects.toThrow(/not found/);
    await expect(preview(otherAdmin, p)).rejects.toThrow(/not found/);
    await expect(preview(hm, { ...p, location_id: otherHouse })).rejects.toThrow(/not found/);
    expect(await preview(hm, p)).toHaveLength(2);
  });
});

describe("scale", () => {
  it("publishes a full year of daily shifts for one worker in one call", async () => {
    const yearWorker = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, ndis_screening_status) values ($1,'Yan','Y','cleared') returning id", [org])).id;
    await db.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) select $1, $2, d, '00:00', '00:00' from generate_series(0,6) d", [org, yearWorker]);
    const t = Date.now();
    const r = await publish(coord, { location_id: otherHouse, employee_id: yearWorker, frequency: "daily", starts_on: "2031-01-01", ends_on: "2031-12-31", start_time: "09:00", end_time: "11:00", title: "Year" });
    const ms = Date.now() - t;
    expect(r.created).toBe(365);
    expect(r.assigned).toBe(365);
    console.log(`  year of daily shifts published in ${ms} ms`);
    expect(ms).toBeLessThan(30_000);
  });
});

describe("publish", () => {
  let a: Published, b: Published, c: Published, d: Published;

  beforeAll(async () => {
    a = await publish(coord, { ...base(), employee_id: wA, days: [1, 2, 3, 4, 5], start_time: "06:00", end_time: "14:00", title: "Morning" });
    b = await publish(hm, { ...base(), employee_id: wB, days: [1, 3, 5], start_time: "14:00", end_time: "22:00", title: "Afternoon" });
    c = await publish(coord, { ...base(), employee_id: wC, days: [2, 4], start_time: "14:00", end_time: "22:00", title: "Afternoon" });
    d = await publish(coord, { ...base(), employee_id: wD, frequency: "daily", start_time: "22:00", end_time: "06:00", title: "Overnight" });
  });

  it("creates ordinary shifts with assignments for each worker", async () => {
    expect([a.created, b.created, c.created, d.created]).toEqual([10, 6, 4, 14]);
    expect([a.assigned, b.assigned, d.assigned]).toEqual([10, 6, 14]);
    const s = await one<{ status: string; service_location_id: string; recurrence_id: string }>(db, "select status, service_location_id, recurrence_id from public.shifts where id = $1", [a.first_shift_id]);
    expect(s.service_location_id).toBe(house);
    expect(s.recurrence_id).toBe(a.recurrence_id);
    expect(s.status).toBe("assigned"); // the existing status rules ran
    // Shift history (audit) recorded the change.
    const audit = await one<{ n: number }>(db, "select count(*)::int n from public.audit_logs where entity_type = 'shifts' and entity_id = $1", [a.first_shift_id]);
    expect(audit.n).toBeGreaterThan(0);
  });

  it("leaves conflicting dates open instead of double-booking", async () => {
    expect(c.assigned).toBe(3);
    expect(c.left_open).toEqual(["2030-10-08"]);
    const open = await one<{ n: number }>(db, "select count(*)::int n from public.shifts s where s.recurrence_id = $1 and not exists (select 1 from public.shift_assignments x where x.shift_id = s.id and x.status in ('assigned','accepted'))", [c.recurrence_id]);
    expect(open.n).toBe(1);
  });

  it("sends each worker one summary instead of one message per shift", async () => {
    expect(await notifs(users[wA], "shift_assigned")).toBe(1);
    expect(await notifs(users[wD], "shift_assigned")).toBe(1);
  });

  it("keeps local times across daylight saving", async () => {
    const times = await as<{ starts_at: string }>(coord, "select starts_at from public.shifts where recurrence_id = $1 order by starts_at", [a.recurrence_id]);
    expect(new Set(times.map((t) => local(t.starts_at)))).toEqual(new Set(["06:00"]));
    const nights = await as<{ starts_at: string; ends_at: string }>(coord, "select starts_at, ends_at from public.shifts where recurrence_id = $1 order by starts_at", [d.recurrence_id]);
    expect(nights.every((n) => local(n.starts_at) === "22:00" && local(n.ends_at) === "06:00")).toBe(true);
  });

  it("feeds coverage, and relief workers can fill the open shift with the existing allocation", async () => {
    const cov = await as<{ confirmed: number; label: string }>(coord, "select * from public.house_coverage($1, '2030-10-08', 1)", [house]);
    expect(cov).toHaveLength(0); // no requirements yet: coverage lists requirement windows only
    const openShift = (await one<{ id: string }>(db, "select s.id from public.shifts s where s.recurrence_id = $1 and not exists (select 1 from public.shift_assignments x where x.shift_id = s.id)", [c.recurrence_id])).id;
    const res = await as<{ r: { assignment_id: string } }>(coord, "select public.assign_worker($1,$2,'assign') as r", [openShift, wRelief]);
    expect(res[0].r.assignment_id).toBeTruthy();
    // The relief worker is a conflict for nobody else and now covers the shift.
    expect((await one<{ status: string }>(db, "select status from public.shifts where id = $1", [openShift])).status).toBe("assigned");
  });

  it("can be extended to a later end date, still bounded", async () => {
    const r = (await as<{ r: Published }>(coord, "select public.extend_house_pattern($1, '2030-10-20') as r", [a.recurrence_id]))[0].r;
    expect(r.created).toBe(5);
    await fails(coord, "select public.extend_house_pattern($1, '2030-10-01')", [a.recurrence_id], /after the current last date/);
  });

  describe("changes", () => {
    it("this and future: swaps the worker and times from a date, leaving earlier shifts", async () => {
      // From Wednesday 9 October, Bea's afternoons go to Rae at 15:00–23:00.
      const from = (await one<{ id: string }>(db, "select id from public.shifts where recurrence_id = $1 and (starts_at at time zone 'Australia/Melbourne')::date = '2030-10-09'", [b.recurrence_id])).id;
      const r = (await as<{ r: { changed: number; left_alone: number; recurrence_id: string } }>(coord, "select public.change_house_pattern($1,'future',$2) as r", [
        from, { employee_id: wRelief, start_time: "15:00", end_time: "23:00" },
      ]))[0].r;
      expect(r.changed).toBe(2); // Wed 9 and Fri 11 Oct
      expect(r.recurrence_id).not.toBe(b.recurrence_id); // the pattern was split
      const rows = await as<{ d: string; t: string; who: string | null }>(coord,
        `select to_char(s.starts_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD') d, to_char(s.starts_at at time zone 'Australia/Melbourne', 'HH24:MI') t,
                (select a.employee_id::text from public.shift_assignments a where a.shift_id = s.id and a.status in ('assigned','accepted') limit 1) who
           from public.shifts s where s.recurrence_id in ($1, $2) order by s.starts_at`, [b.recurrence_id, r.recurrence_id]);
      expect(rows.filter((x) => x.d < "2030-10-09").every((x) => x.t === "14:00" && x.who === wB)).toBe(true);
      expect(rows.filter((x) => x.d >= "2030-10-09").every((x) => x.t === "15:00" && x.who === wRelief)).toBe(true);
      // One message each.
      expect(await notifs(users[wB], "shift_changed")).toBe(1);
      // Rae: one for the single relief shift earlier, one summary for these.
      expect(await notifs(users[wRelief], "shift_assigned")).toBe(2);
    });

    it("whole pattern: never touches started, completed or cancelled shifts", async () => {
      const done = (await one<{ id: string }>(db, "select id from public.shifts where recurrence_id = $1 order by starts_at limit 1", [a.recurrence_id])).id;
      await db.query("update public.shifts set status = 'completed' where id = $1", [done]);
      const r = (await as<{ r: { changed: number; left_alone: number } }>(coord, "select public.change_house_pattern($1,'all',$2) as r", [done, { title: "Early" }]))[0].r;
      expect(r.left_alone).toBe(1);
      expect(r.changed).toBe(14);
      expect((await one<{ title: string }>(db, "select title from public.shifts where id = $1", [done])).title).toBe("Morning");
    });

    it("moving times into a worker's leave is caught by the existing conflict rules", async () => {
      // Ash is given leave on Thursday 10 October; moving the whole pattern re-checks every allocation.
      await db.query("insert into public.employee_unavailability (organisation_id, employee_id, kind, status, starts_at, ends_at) values ($1,$2,'leave','approved', '2030-10-09 13:00Z', '2030-10-10 13:00Z')", [org, wA]);
      const firstA = (await one<{ id: string }>(db, "select id from public.shifts where recurrence_id = $1 and status <> 'completed' order by starts_at limit 1", [a.recurrence_id])).id;
      await fails(coord, "select public.change_house_pattern($1,'all',$2)", [firstA, { start_time: "07:00", end_time: "15:00" }], /SCHEDULING_CONFLICT/);
      // Coordinators don't hold the override permission, so a reason alone is not enough.
      await fails(coord, "select public.change_house_pattern($1,'all',$2)", [firstA, { start_time: "07:00", end_time: "15:00", override_reason: "Agreed with Ash" }], /OVERRIDE_NOT_PERMITTED/);
      // Administrators can override with a reason; nothing was half-applied before.
      const r = (await as<{ r: { changed: number } }>(admin, "select public.change_house_pattern($1,'all',$2) as r", [firstA, { start_time: "07:00", end_time: "15:00", override_reason: "Agreed with Ash" }]))[0].r;
      expect(r.changed).toBe(14);
    });

    it("ending a pattern cancels later shifts but keeps them on record", async () => {
      const n = (await as<{ n: number }>(coord, "select public.end_house_pattern($1, '2030-10-06', 'House closing for repairs') as n", [d.recurrence_id]))[0].n;
      expect(n).toBe(7);
      const rows = await one<{ cancelled: number; total: number }>(db, "select count(*) filter (where status = 'cancelled')::int cancelled, count(*)::int total from public.shifts where recurrence_id = $1", [d.recurrence_id]);
      expect(rows).toEqual({ cancelled: 7, total: 14 });
      expect(await notifs(users[wD], "shift_cancelled")).toBe(1);
      await fails(coord, "select public.end_house_pattern($1, '2030-10-06', 'no')", [d.recurrence_id], /reason/);
    });

    it("changes are limited by permission and location", async () => {
      const s = (await one<{ id: string }>(db, "select id from public.shifts where recurrence_id = $1 and status not in ('completed','cancelled') order by starts_at desc limit 1", [a.recurrence_id])).id;
      await fails(workerUser, "select public.change_house_pattern($1,'all','{}')", [s], /not found/);
      await fails(otherAdmin, "select public.change_house_pattern($1,'all','{}')", [s], /not found/);
      await fails(otherAdmin, "select public.end_house_pattern($1, '2030-10-06', 'Not my house at all')", [a.recurrence_id], /not found/);
    });
  });
});
