/**
 * 1.1.7 House teams and staffing requirements.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, hm: string, worker: string, otherAdmin: string;
let org: string, houseA: string, houseB: string, otherHouse: string;
let empA: string, empB: string, empC: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const as = <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);
const save = async (user: string, p: object) => (await as<{ id: string }>(user, "select public.save_house_assignment($1) as id", [p]))[0].id;

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@h.test");
  coord = await createUser(db, "coord@h.test");
  hm = await createUser(db, "hm@h.test");
  worker = await createUser(db, "worker@h.test");
  otherAdmin = await createUser(db, "admin@other.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("House Care", "78978978978")])).id);
  const otherOrg = await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other House", "98798798798")])).id);
  const role = async (key: string) => (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [org, key])).id;
  const member = async (u: string, r: string, key: string) =>
    (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4) returning id", [org, u, r, await role(key)])).id;
  await member(coord, "coordinator", "coordinator");
  const mHm = await member(hm, "coordinator", "coordinator");
  await member(worker, "support_worker", "support_worker");
  const loc = async (o: string, n: string) => (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home') returning id", [o, n])).id;
  houseA = await loc(org, "Banksia House");
  houseB = await loc(org, "Wattle House");
  otherHouse = await loc(otherOrg, "Elsewhere House");
  const emp = async (n: string, user: string | null = null) =>
    (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id) values ($1,$2,'E',$3) returning id", [org, n, user])).id;
  empA = await emp("Avery", worker);
  empB = await emp("Blake");
  empC = await emp("Casey");
  await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));
});

describe("house teams", () => {
  it("managers add employees with a type, role and dates; the employee is placed at the location", async () => {
    const id = await save(coord, { location_id: houseA, employee_id: empA, assignment_type: "permanent", team_role: "house_manager", starts_on: "2026-01-01" });
    expect(id).toBeTruthy();
    const loc = await one<{ n: number }>(db, "select count(*)::int n from public.employee_locations where employee_id = $1 and location_id = $2", [empA, houseA]);
    expect(loc.n).toBe(1);
  });

  it("an employee can work across several houses but not twice in one house at the same time", async () => {
    await save(coord, { location_id: houseB, employee_id: empA, assignment_type: "relief", starts_on: "2026-02-01" });
    await fails(coord, "select public.save_house_assignment($1)", [{ location_id: houseA, employee_id: empA, assignment_type: "regular", starts_on: "2026-06-01" }], /already on the team/);
  });

  it("ending an assignment keeps it as history and allows a new one afterwards", async () => {
    const id = await save(coord, { location_id: houseA, employee_id: empB, assignment_type: "regular", starts_on: "2026-01-01" });
    await as(coord, "select public.end_house_assignment($1,'2026-03-31','Moved to Wattle')", [id]);
    await save(coord, { location_id: houseB, employee_id: empB, assignment_type: "permanent", starts_on: "2026-04-01" });
    await save(coord, { location_id: houseA, employee_id: empB, assignment_type: "relief", starts_on: "2026-05-01" });
    const rows = await as<{ ends_on: string | null; end_reason: string | null }>(coord, "select ends_on, end_reason from public.house_assignments where employee_id = $1 and location_id = $2 order by starts_on", [empB, houseA]);
    expect(rows).toHaveLength(2);
    expect(rows[0].end_reason).toBe("Moved to Wattle");
    await fails(coord, "select public.end_house_assignment($1,'2025-01-01')", [id], /on or after/);
  });

  it("validates type rules", async () => {
    await fails(coord, "select public.save_house_assignment($1)", [{ location_id: houseB, employee_id: empC, assignment_type: "temporary", starts_on: "2026-01-01" }], /end date/);
    await fails(coord, "select public.save_house_assignment($1)", [{ location_id: houseB, employee_id: empC, starts_on: "2026-01-01" }], /type/);
  });

  it("is limited by permission and location", async () => {
    await fails(worker, "select public.save_house_assignment($1)", [{ location_id: houseA, employee_id: empC, assignment_type: "regular", starts_on: "2026-01-01" }], /not found/);
    await fails(hm, "select public.save_house_assignment($1)", [{ location_id: houseB, employee_id: empC, assignment_type: "regular", starts_on: "2026-01-01" }], /not found/);
    await save(hm, { location_id: houseA, employee_id: empC, assignment_type: "regular", starts_on: "2026-01-01" });
    await fails(otherAdmin, "select public.save_house_assignment($1)", [{ location_id: houseA, employee_id: empC, assignment_type: "relief", starts_on: "2027-01-01" }], /not found/);
    await fails(admin, "select public.save_house_assignment($1)", [{ location_id: otherHouse, employee_id: empC, assignment_type: "relief", starts_on: "2027-01-01" }]);
    // Reads: house manager sees House A only; the worker sees their own; the other organisation nothing.
    const locs = new Set((await as<{ location_id: string }>(hm, "select location_id from public.house_assignments")).map((r) => r.location_id));
    expect(locs).toEqual(new Set([houseA]));
    const mine = await as<{ employee_id: string }>(worker, "select employee_id from public.house_assignments");
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.employee_id === empA)).toBe(true);
    expect(await as(otherAdmin, "select id from public.house_assignments")).toHaveLength(0);
    await fails(admin, "delete from public.house_assignments", [], /permission denied/);
  });
});

describe("staffing requirements and coverage", () => {
  let day: string, overnight: string, shiftDay: string;
  // A fixed Monday in the future, in Melbourne time.
  const monday = "2030-01-07";

  beforeAll(async () => {
    day = (await as<{ id: string }>(coord, "select public.save_staffing_requirement($1) as id", [
      { location_id: houseA, label: "Day", days: [1, 2, 3, 4, 5], start_time: "06:00", end_time: "14:00", workers_required: 2 },
    ]))[0].id;
    overnight = (await as<{ id: string }>(coord, "select public.save_staffing_requirement($1) as id", [
      { location_id: houseA, label: "Overnight", days: [1], start_time: "22:00", end_time: "06:00", workers_required: 1 },
    ]))[0].id;
    // Day shift on Monday 6am–2pm with two workers: one permanent (Avery), one not on the team (Casey ended? no: Casey is regular) and an offer.
    const shift = async (start: string, end: string, needed: number) =>
      (await one<{ id: string }>(db,
        "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, service_location_id, required_workers) values ($1,'S','other','open', ($2::timestamp at time zone 'Australia/Melbourne'), ($3::timestamp at time zone 'Australia/Melbourne'), $4, $5) returning id",
        [org, start, end, houseA, needed])).id;
    shiftDay = await shift(`${monday} 06:00`, `${monday} 14:00`, 2);
    const early = await shift(`${monday} 06:00`, `${monday} 10:00`, 1); // covers only part of the window
    const assign = (s: string, e: string, status: string) =>
      db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,$4)", [org, s, e, status]);
    await assign(shiftDay, empA, "accepted");
    await assign(early, empB, "assigned"); // Blake is relief at House A
    await assign(shiftDay, empC, "offered");
  });

  type Slot = { slot_date: string; label: string; required: number; confirmed: number; offered: number; relief: number; open_shifts: number; starts_at: string; ends_at: string };
  const coverage = (user: string, from = monday, days = 2) =>
    as<Slot>(user, "select * from public.house_coverage($1,$2,$3)", [houseA, from, days]);

  it("lists each window with required and confirmed staff from real shifts", async () => {
    const slots = await coverage(coord);
    const ymd = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
    const dayMon = slots.find((s) => s.label === "Day" && ymd(s.slot_date) === "2030-01-07")!;
    expect(dayMon.required).toBe(2);
    // Avery all window; Blake only until 10am, so the lowest moment has 1 worker.
    expect(dayMon.confirmed).toBe(1);
    expect(dayMon.offered).toBe(1);
    expect(dayMon.relief).toBe(1); // Blake is relief at this house
    expect(dayMon.open_shifts).toBe(1); // the day shift needs 2 and has 1 allocated
    // The overnight window runs into Tuesday and has nobody.
    const night = slots.find((s) => s.label === "Overnight")!;
    expect(night.confirmed).toBe(0);
    expect(new Date(night.ends_at).getTime() - new Date(night.starts_at).getTime()).toBe(8 * 3600_000);
    // Tuesday has a Day window but no Overnight one.
    expect(slots.filter((s) => s.label === "Overnight")).toHaveLength(1);
    expect(slots.filter((s) => s.label === "Day")).toHaveLength(2);
  });

  it("keeps local times across a daylight saving change", async () => {
    // Melbourne moves clocks forward on Sunday 6 October 2030; a Monday window stays 6am–2pm local.
    await as(coord, "select public.save_staffing_requirement($1)", [{ id: day, label: "Day", days: [0, 1, 2, 3, 4, 5, 6], start_time: "06:00", end_time: "14:00", workers_required: 2 }]);
    const slots = await coverage(coord, "2030-10-05", 3);
    const hours = slots.filter((s) => s.label === "Day").map((s) =>
      new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "2-digit", hour12: false }).format(new Date(s.starts_at)),
    );
    expect(hours).toEqual(["06", "06", "06"]);
  });

  it("is only available to people who can see the house", async () => {
    await expect(coverage(worker)).rejects.toThrow(/not found/);
    await expect(coverage(otherAdmin)).rejects.toThrow(/not found/);
    expect((await coverage(hm)).length).toBeGreaterThan(0);
    await fails(worker, "select public.save_staffing_requirement($1)", [{ location_id: houseA, label: "X", days: [1], start_time: "09:00", end_time: "10:00" }], /not found/);
    await fails(hm, "select public.save_staffing_requirement($1)", [{ location_id: houseB, label: "X", days: [1], start_time: "09:00", end_time: "10:00" }], /not found/);
    await fails(coord, "select public.save_staffing_requirement($1)", [{ location_id: houseA, label: "X", days: [], start_time: "09:00", end_time: "10:00" }], /at least one day/);
    expect(await as(worker, "select id from public.house_staffing_requirements")).toHaveLength(0);
  });

  it("requirements can be removed", async () => {
    await as(coord, "select public.delete_staffing_requirement($1)", [overnight]);
    expect((await coverage(coord)).some((s) => s.label === "Overnight")).toBe(false);
    void shiftDay;
  });
});
