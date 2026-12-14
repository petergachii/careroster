import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

/**
 * 1.2.9: an organisation can require a progress note before clock-out.
 * Enforced in clock_out itself, so every app (web and mobile) gets the same rule.
 */
let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, emp: string, emp2: string, pat: string, pat2: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const uuid = () => crypto.randomUUID();
const CONTENT = { presentation: "Calm and chatty on arrival.", activities: "Walked to the park." };

async function shiftWith(employee: string, participants: string[], startMin = -5, lenMin = 15) {
  const s = await one<{ id: string }>(db,
    `insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, created_by)
     values ($1, 'Note rule test', 'personal_care', 'open', now() + make_interval(mins => $2), now() + make_interval(mins => $2 + $3), $4) returning id`,
    [org, startMin, lenMin, coord]);
  const a = await one<{ id: string }>(db,
    "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id",
    [org, s.id, employee]);
  for (const p of participants)
    await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, s.id, p]);
  return { shift: s.id, assignment: a.id };
}
const clockIn = (user: string, a: string) => asUser(db, user, (tx) => tx.query("select public.clock_in($1,$2,null,null)", [a, uuid()]));
const clockOut = (user: string, a: string) => asUser(db, user, (tx) => tx.query("select public.clock_out($1,$2,true,null,null,null)", [a, uuid()]));
const requirements = (user: string, a: string) =>
  asUser(db, user, async (tx) => (await one<{ r: Record<string, unknown> }>(tx, "select public.my_clock_out_requirements($1) r", [a])).r);
const writeNote = (user: string, a: string, p: string, submit = true) =>
  asUser(db, user, async (tx) => {
    const id = (await one<{ id: string }>(tx, "select public.save_progress_note($1,$2,$3) id", [a, p, CONTENT])).id;
    if (submit) await tx.query("select public.submit_progress_note($1)", [id]);
  });
const setRule = (user: string, on: boolean) => asUser(db, user, (tx) => tx.query("select public.set_clock_out_note_required($1,$2)", [org, on]));

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@note-rule.test");
  coord = await createUser(db, "coord@note-rule.test");
  worker = await createUser(db, "worker@note-rule.test");
  worker2 = await createUser(db, "worker2@note-rule.test");
  adminB = await createUser(db, "admin@note-rule-b.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Note Rule A", "61616161616")])).id);
  await asUser(db, adminB, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("Note Rule B", "62626262626")]));
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Wes','W','cleared') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Oli','O','cleared') returning id", [org, worker2])).id;
    pat = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01') returning id", [org])).id;
    pat2 = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Quinn','Q','1990-01-01') returning id", [org])).id;
  });
  // Make "activities" required too, so a note must be genuinely complete to count.
  await db.query("update public.progress_note_sections set required = true where code = 'activities'");
}, 60_000);

describe("setting", () => {
  it("is off by default, so existing organisations behave as before", async () => {
    const { assignment } = await shiftWith(emp, [pat]);
    await clockIn(worker, assignment);
    expect(await requirements(worker, assignment)).toMatchObject({ note_required: false, can_clock_out: true });
    await clockOut(worker, assignment);
  });

  it("only an administrator can turn it on", async () => {
    await expect(setRule(coord, true)).rejects.toThrow(/Only administrators/);
    await expect(setRule(worker, true)).rejects.toThrow(/Only administrators/);
    await expect(asUser(db, adminB, (tx) => tx.query("select public.set_clock_out_note_required($1,true)", [org]))).rejects.toThrow(/Only administrators/);
    await setRule(admin, true);
    expect((await rows<{ r: boolean }>(admin, "select require_note_before_clock_out r from public.organisations where id = $1", [org]))[0].r).toBe(true);
  });
});

describe("clock-out with the rule on", () => {
  it("refuses until every participant has a submitted note, naming who is missing", async () => {
    const { assignment } = await shiftWith(emp, [pat, pat2]);
    await clockIn(worker, assignment);
    const before = await requirements(worker, assignment);
    expect(before).toMatchObject({ note_required: true, can_clock_out: false, exception: "none" });
    expect((before.missing_participant_ids as string[]).sort()).toEqual([pat, pat2].sort());

    const err = (await clockOut(worker, assignment).then(
      () => null,
      (e: { message: string; detail?: string }) => e,
    ))!;
    expect(err.message).toMatch(/NOTE_REQUIRED/);
    expect(String(err.detail).split(",").sort()).toEqual([pat, pat2].sort());

    await writeNote(worker, assignment, pat, false); // a draft doesn't count
    await expect(clockOut(worker, assignment)).rejects.toThrow(/NOTE_REQUIRED/);
    await writeNote(worker, assignment, pat);
    expect((await requirements(worker, assignment)).missing_participant_ids).toEqual([pat2]);
    await writeNote(worker, assignment, pat2);
    expect(await requirements(worker, assignment)).toMatchObject({ can_clock_out: true, missing_participant_ids: [] });
    await clockOut(worker, assignment);
  });

  it("doesn't apply to a shift with no participants", async () => {
    const { assignment } = await shiftWith(emp, []);
    await clockIn(worker, assignment);
    await clockOut(worker, assignment);
  });

  it("only the allocated worker can read the requirements", async () => {
    const { assignment } = await shiftWith(emp2, [pat]);
    await expect(requirements(worker, assignment)).rejects.toThrow(/not found/);
    await expect(asUser(db, adminB, (tx) => tx.query("select public.my_clock_out_requirements($1)", [assignment]))).rejects.toThrow(/not found/);
  });
});

describe("audited exception", () => {
  let assignment: string, exception: string;

  it("the worker asks; managers are notified; clock-out stays blocked while pending", async () => {
    ({ assignment } = await shiftWith(emp, [pat]));
    await expect(asUser(db, worker, (tx) => tx.query("select public.request_clock_out_note_exception($1,'Crisis')", [assignment]))).rejects.toThrow(/only while clocked in/);
    await clockIn(worker, assignment);
    await expect(asUser(db, worker, (tx) => tx.query("select public.request_clock_out_note_exception($1,'x')", [assignment]))).rejects.toThrow(/Say why/);
    exception = await asUser(db, worker, async (tx) =>
      (await one<{ id: string }>(tx, "select public.request_clock_out_note_exception($1,'Participant unwell; I am handing over to the ambulance crew') id", [assignment])).id);
    // Asking twice returns the same open request.
    const again = await asUser(db, worker, async (tx) => (await one<{ id: string }>(tx, "select public.request_clock_out_note_exception($1,'Again') id", [assignment])).id);
    expect(again).toBe(exception);
    expect(await rows(coord, "select 1 from public.notifications where title = 'Clock-out without a progress note requested'")).toHaveLength(1);
    expect((await requirements(worker, assignment)).exception).toBe("pending");
    await expect(clockOut(worker, assignment)).rejects.toThrow(/NOTE_REQUIRED/);
  });

  it("workers, other organisations and plain resolution can't approve it", async () => {
    await expect(asUser(db, worker, (tx) => tx.query("select public.approve_clock_out_note_exception($1,'ok')", [exception]))).rejects.toThrow(/not found/);
    await expect(asUser(db, adminB, (tx) => tx.query("select public.approve_clock_out_note_exception($1,'ok')", [exception]))).rejects.toThrow(/not found/);
    await expect(asUser(db, worker, (tx) => tx.query("update public.attendance_exceptions set override_approved_at = now() where id = $1", [exception]))).rejects.toThrow(/permission denied/);
    await expect(clockOut(worker, assignment)).rejects.toThrow(/NOTE_REQUIRED/);
  });

  it("a coordinator approves; the worker can clock out; it's recorded and audited", async () => {
    await expect(asUser(db, coord, (tx) => tx.query("select public.approve_clock_out_note_exception($1,'')", [exception]))).rejects.toThrow(/short note/);
    await asUser(db, coord, (tx) => tx.query("select public.approve_clock_out_note_exception($1,'Approved by phone; note to follow tomorrow')", [exception]));
    expect((await requirements(worker, assignment)).exception).toBe("approved");
    await clockOut(worker, assignment);
    const x = (await rows<{ status: string; override_approved_by: string; resolution: string }>(coord,
      "select status, override_approved_by, resolution from public.attendance_exceptions where id = $1", [exception]))[0];
    expect(x).toMatchObject({ status: "resolved", override_approved_by: coord });
    expect(x.resolution).toMatch(/^Clock-out without a note approved:/);
    expect(await rows(coord, "select 1 from public.shift_events where event = 'clock_out_note_exception_approved'")).toHaveLength(1);
    const audit = await db.query("select 1 from public.audit_logs where entity_type = 'attendance_exceptions' and entity_id = $1 and action = 'update'", [exception]);
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  it("an approval can't be attached to any other kind of exception", async () => {
    const { shift, assignment: a2 } = await shiftWith(emp2, [pat]);
    const late = await asUser(db, coord, async (tx) => (await one<{ id: string }>(tx, "select public.record_attendance_exception($1,$2,'late_arrival','Bus late') id", [shift, a2])).id);
    await expect(asUser(db, coord, (tx) => tx.query("select public.approve_clock_out_note_exception($1,'ok')", [late]))).rejects.toThrow(/Only a clock-out without a note/);
    await expect(db.query("update public.attendance_exceptions set override_approved_at = now() where id = $1", [late])).rejects.toThrow(/override_kind/);
  });
});
