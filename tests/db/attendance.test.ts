import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, emp: string, emp2: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);
const uuid = () => crypto.randomUUID();

/** A shift starting `startMin` minutes from now, lasting `lenMin`, with `employee` allocated (accepted). */
async function shiftWith(startMin: number, lenMin: number, employee = emp, status: "accepted" | "offered" = "accepted") {
  const s = await one<{ id: string }>(db,
    `insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, created_by)
     values ($1, 'Attendance test', 'personal_care', 'open', now() + make_interval(mins => $2), now() + make_interval(mins => $2 + $3), $4) returning id`,
    [org, startMin, lenMin, coord]);
  const a = await one<{ id: string }>(db,
    "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,$4) returning id",
    [org, s.id, employee, status]);
  return { shift: s.id, assignment: a.id };
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@att.test");
  coord = await createUser(db, "coord@att.test");
  worker = await createUser(db, "worker@att.test");
  worker2 = await createUser(db, "worker2@att.test");
  adminB = await createUser(db, "admin@attb.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Attend A", "77777777777")])).id);
  await asUser(db, adminB, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("Attend B", "88888888888")]));
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Wes','W','cleared') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Oli','O','cleared') returning id", [org, worker2])).id;
  });
}, 60_000);

const clockIn = (user: string, assignment: string, req = uuid(), loc: unknown = null, late: string | null = null) =>
  asUser(db, user, async (tx) => (await one<{ r: Record<string, unknown> }>(tx, "select public.clock_in($1,$2,$3,$4) r", [assignment, req, loc, late])).r);
const clockOut = (user: string, assignment: string, completed = true, tasks: string | null = null, early: string | null = null, req = uuid()) =>
  asUser(db, user, async (tx) => (await one<{ r: Record<string, unknown> }>(tx, "select public.clock_out($1,$2,$3,$4,$5,null) r", [assignment, req, completed, tasks, early])).r);

/** Clock the user out of anything still open (tests run in sequence and reuse workers). */
async function closeOpen(user: string) {
  const open = await rows<{ assignment_id: string }>(user, "select assignment_id from public.shift_attendance where clock_out_at is null and clock_in_at is not null");
  for (const o of open) await clockOut(user, o.assignment_id, true, null, "Closing earlier test shift");
}

describe("clock in", () => {
  it("records server time, starts the shift and adds to the timeline", async () => {
    const { shift, assignment } = await shiftWith(-5, 120);
    const r = await clockIn(worker, assignment);
    expect(r.clock_in_at).toBeTruthy();
    expect(r.clock_in_method).toBe("worker_app");
    const s = (await rows<{ status: string }>(coord, "select status from public.shifts where id = $1", [shift]))[0];
    expect(s.status).toBe("in_progress");
    const ev = await rows<{ event: string }>(coord, "select event from public.shift_events where shift_id = $1 and event in ('clocked_in','started')", [shift]);
    expect(ev.map((e) => e.event).sort()).toEqual(["clocked_in", "started"]);
  });

  it("rejects offered workers, other workers, too-early and ended shifts", async () => {
    const offered = await shiftWith(-5, 60, emp, "offered");
    await expect(clockIn(worker, offered.assignment)).rejects.toThrow(/Accept the shift/);
    const mine = await shiftWith(-5, 60, emp2);
    await expect(clockIn(worker, mine.assignment)).rejects.toThrow(/not found/);
    const early = await shiftWith(120, 60, emp2);
    await expect(clockIn(worker2, early.assignment)).rejects.toThrow(/60 minutes before/);
    const ended = await shiftWith(-180, 60, emp2);
    await expect(clockIn(worker2, ended.assignment)).rejects.toThrow(/has ended/);
  });

  it("prevents duplicate clock-ins but safely repeats the same request", async () => {
    const { assignment } = await shiftWith(-2, 60, emp2);
    const req = uuid();
    const first = await clockIn(worker2, assignment, req);
    const again = await clockIn(worker2, assignment, req); // retried after a dropped connection
    expect(again.id).toBe(first.id);
    expect(again.clock_in_at).toBe(first.clock_in_at);
    await expect(clockIn(worker2, assignment)).rejects.toThrow(/already clocked in/);
    // The database itself refuses a second attendance row for one allocation.
    await expect(
      db.query("insert into public.shift_attendance (organisation_id, shift_id, assignment_id, employee_id, clock_in_at) select organisation_id, shift_id, assignment_id, employee_id, now() from public.shift_attendance where assignment_id = $1", [assignment]),
    ).rejects.toThrow(/duplicate key/);
    await clockOut(worker2, assignment, true, null, "Test finished early");
  });

  it("needs a reason when more than 10 minutes late, and records a late-arrival exception", async () => {
    await closeOpen(worker2);
    const { assignment } = await shiftWith(-30, 120, emp2);
    await expect(clockIn(worker2, assignment)).rejects.toThrow(/LATE_REASON_REQUIRED/);
    await clockIn(worker2, assignment, uuid(), null, "Bus was cancelled");
    const x = await rows<{ kind: string; reason: string }>(worker2, "select kind, reason from public.attendance_exceptions where assignment_id = $1", [assignment]);
    expect(x).toHaveLength(1);
    expect(x[0].kind).toBe("late_arrival");
    expect(x[0].reason).toMatch(/Bus was cancelled \(\d+ min late\)/);
  });

  it("stores location only when the organisation enabled it", async () => {
    await closeOpen(worker);
    const off = await shiftWith(-2, 30, emp);
    const r1 = await clockIn(worker, off.assignment, uuid(), { lat: -37.98, lng: 145.21, accuracy_m: 12 });
    expect(r1.clock_in_location).toBeNull();
    await clockOut(worker, off.assignment, true, null, "Finished early as planned");

    await fails(coord, "select public.set_attendance_location($1, true)", [org], /do not have permission/);
    await asUser(db, admin, (tx) => tx.query("select public.set_attendance_location($1, true)", [org]));
    const on = await shiftWith(-2, 30, emp);
    const r2 = await clockIn(worker, on.assignment, uuid(), { lat: -37.98, lng: 145.21, accuracy_m: 12, extra: "ignored" });
    expect(r2.clock_in_location).toMatchObject({ lat: -37.98, lng: 145.21, accuracy_m: 12 });
    expect(r2.clock_in_location).not.toHaveProperty("extra");
    await clockOut(worker, on.assignment, true, null, "Finished early as planned");
    await asUser(db, admin, (tx) => tx.query("select public.set_attendance_location($1, false)", [org]));
  });
});

describe("clock out", () => {
  it("can't clock out before clocking in", async () => {
    const { assignment } = await shiftWith(-5, 60, emp2);
    await expect(clockOut(worker2, assignment)).rejects.toThrow(/Clock in before/);
  });

  it("calculates worked minutes and completes the shift when everyone is done", async () => {
    await closeOpen(worker2);
    const { shift, assignment } = await shiftWith(-55, 60, emp2);
    await clockIn(worker2, assignment, uuid(), null, "Running late from previous client");
    // Move the clock-in back to 50 minutes ago (as if the shift had run) — test setup only.
    await db.query("update public.shift_attendance set clock_in_at = now() - interval '50 minutes' where assignment_id = $1", [assignment]);
    const r = await clockOut(worker2, assignment);
    expect(r.worked_minutes).toBe(50);
    expect((await rows<{ status: string }>(coord, "select status from public.shifts where id = $1", [shift]))[0].status).toBe("completed");
    await expect(clockOut(worker2, assignment)).rejects.toThrow(/already clocked out/);
  });

  it("an early finish needs a reason; an incomplete shift needs the outstanding tasks", async () => {
    await closeOpen(worker2);
    const { assignment } = await shiftWith(-5, 120, emp2);
    await clockIn(worker2, assignment);
    await expect(clockOut(worker2, assignment)).rejects.toThrow(/EARLY_REASON_REQUIRED/);
    await expect(clockOut(worker2, assignment, false, null, "Participant unwell")).rejects.toThrow(/what was not completed/);
    const r = await clockOut(worker2, assignment, false, "Dinner not prepared", "Participant unwell, went to bed");
    expect(r.shift_completed).toBe(false);
    expect(r.incomplete_tasks).toBe("Dinner not prepared");
    const kinds = await rows<{ kind: string }>(coord, "select kind from public.attendance_exceptions where assignment_id = $1", [assignment]);
    expect(kinds.map((k) => k.kind)).toContain("early_departure");
    const notes = await rows<{ title: string }>(coord, "select title from public.notifications where entity_id = (select shift_id from public.shift_assignments where id = $1)", [assignment]);
    expect(notes.map((n) => n.title)).toEqual(expect.arrayContaining(["Early finish recorded", "Shift not fully completed"]));
  });
});

describe("corrections", () => {
  it("managers correct with a reason; every change is kept; the worker is told", async () => {
    const { assignment } = await shiftWith(-180, 120, emp2);
    const start = new Date(Date.now() - 178 * 60_000).toISOString();
    const end = new Date(Date.now() - 60 * 60_000).toISOString();
    await fails(coord, "select public.correct_attendance($1,$2,$3,$4)", [assignment, start, end, "no"], /reason/);
    await fails(worker2, "select public.correct_attendance($1,$2,$3,$4)", [assignment, start, end, "Forgot to clock in"], /not found/);
    await asUser(db, coord, (tx) => tx.query("select public.correct_attendance($1,$2,$3,$4)", [assignment, start, end, "Worker forgot to clock in; confirmed by family"]));
    const later = new Date(Date.now() - 55 * 60_000).toISOString();
    await asUser(db, coord, (tx) => tx.query("select public.correct_attendance($1,$2,$3,$4)", [assignment, start, later, "Finish time confirmed by participant"]));

    const hist = await rows<{ field: string; old_value: string | null; new_value: string; reason: string; corrected_by: string }>(
      worker2,
      "select c.field, c.old_value, c.new_value, c.reason, c.corrected_by from public.attendance_corrections c join public.shift_attendance a on a.id = c.attendance_id where a.assignment_id = $1 order by c.id",
      [assignment],
    );
    expect(hist.map((h) => h.field)).toEqual(["clock_in_at", "clock_out_at", "clock_out_at"]);
    expect(hist[0].old_value).toBeNull();
    expect(new Date(hist[2].old_value!).toISOString()).toBe(end);
    expect(hist.every((h) => h.corrected_by === coord)).toBe(true);
    const att = (await rows<{ clock_in_method: string; worked_minutes: number }>(coord, "select clock_in_method, worked_minutes from public.shift_attendance where assignment_id = $1", [assignment]))[0];
    expect(att.clock_in_method).toBe("manager_entry");
    expect(att.worked_minutes).toBe(123);
    expect(await rows(worker2, "select 1 from public.notifications where type = 'attendance_corrected'")).not.toHaveLength(0);
  });

  it("nobody can edit attendance, corrections or exceptions directly", async () => {
    await fails(coord, "update public.shift_attendance set clock_in_at = now()", [], /permission denied/);
    await fails(coord, "delete from public.attendance_corrections", [], /permission denied/);
    await fails(worker2, "insert into public.attendance_exceptions (organisation_id, shift_id, kind, reason) select organisation_id, id, 'worker_no_show', 'x x x' from public.shifts limit 1", [], /permission denied/);
  });

  it("another provider sees none of it", async () => {
    expect(await rows(adminB, "select 1 from public.shift_attendance")).toHaveLength(0);
    expect(await rows(adminB, "select 1 from public.attendance_corrections")).toHaveLength(0);
    expect(await rows(adminB, "select 1 from public.attendance_exceptions")).toHaveLength(0);
  });
});

describe("exceptions", () => {
  it("workers record allowed kinds on their own shifts only; managers resolve", async () => {
    const { shift, assignment } = await shiftWith(-10, 120, emp);
    const other = await shiftWith(-10, 120, emp2);
    await fails(worker, "select public.record_attendance_exception($1,$2,'participant_cancellation','Participant cancelled at the door')", [other.shift, other.assignment], /not found/);
    await fails(worker, "select public.record_attendance_exception($1,$2,'worker_no_show','x y z')", [shift, assignment], /Only a coordinator/);
    const id = await asUser(db, worker, async (tx) =>
      (await one<{ id: string }>(tx, "select public.record_attendance_exception($1,$2,'participant_cancellation','Participant cancelled at the door') id", [shift, assignment])).id);
    await fails(worker, "select public.resolve_attendance_exception($1,'done')", [id], /not found/);
    await asUser(db, coord, (tx) => tx.query("select public.resolve_attendance_exception($1,'Shift cancelled, billed as short notice')", [id]));
    const x = (await rows<{ status: string; resolved_by: string }>(worker, "select status, resolved_by from public.attendance_exceptions where id = $1", [id]))[0];
    expect(x).toEqual({ status: "resolved", resolved_by: coord });
  });

  it("a recorded no-show lets the shift complete when the others are done", async () => {
    const { shift } = await shiftWith(-5, 10, emp);
    const a2 = await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id", [org, shift, emp2]);
    await db.query("update public.shifts set required_workers = 2 where id = $1", [shift]);
    const a1 = (await rows<{ id: string }>(worker, "select id from public.shift_assignments where shift_id = $1 and employee_id = $2", [shift, emp]))[0].id;
    await closeOpen(worker);
    await clockIn(worker, a1);
    await clockOut(worker, a1);
    expect((await rows<{ status: string }>(coord, "select status from public.shifts where id = $1", [shift]))[0].status).toBe("in_progress");
    await asUser(db, coord, (tx) => tx.query("select public.record_attendance_exception($1,$2,'worker_no_show','Did not arrive; phone off')", [shift, a2.id]));
    expect((await rows<{ status: string }>(coord, "select status from public.shifts where id = $1", [shift]))[0].status).toBe("completed");
  });
});

describe("missed attendance detection", () => {
  it("raises missed clock-in and clock-out once, and a correction resolves them", async () => {
    const missedIn = await shiftWith(-45, 120, emp2);
    const missedOut = await shiftWith(-200, 120, emp2);
    await db.query("insert into public.shift_attendance (organisation_id, shift_id, assignment_id, employee_id, clock_in_at) values ($1,$2,$3,$4, now() - interval '199 minutes')", [org, missedOut.shift, missedOut.assignment, emp2]);
    await fails(worker2, "select public.refresh_attendance_exceptions($1)", [org], /Not allowed/);
    const n1 = await asUser(db, coord, async (tx) => (await one<{ n: number }>(tx, "select public.refresh_attendance_exceptions($1) n", [org])).n);
    const n2 = await asUser(db, coord, async (tx) => (await one<{ n: number }>(tx, "select public.refresh_attendance_exceptions($1) n", [org])).n);
    expect(n1).toBeGreaterThanOrEqual(2);
    expect(n2).toBe(0);
    const kinds = async (a: string) => (await rows<{ kind: string; status: string }>(coord, "select kind, status from public.attendance_exceptions where assignment_id = $1", [a]));
    expect(await kinds(missedIn.assignment)).toEqual([{ kind: "missed_clock_in", status: "open" }]);
    expect(await kinds(missedOut.assignment)).toEqual([{ kind: "missed_clock_out", status: "open" }]);

    await asUser(db, coord, (tx) =>
      tx.query("select public.correct_attendance($1, now() - interval '44 minutes', null, 'Clock-in confirmed by phone call')", [missedIn.assignment]));
    expect(await kinds(missedIn.assignment)).toEqual([{ kind: "missed_clock_in", status: "resolved" }]);
  });
});
