import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, emp: string, emp2: string, pat: string, otherPat: string;
let shift: string, assignment: string, assignment2: string, futureAssignment: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) => expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);
const save = (user: string, a: string, p: string, content: Record<string, unknown>) =>
  asUser(db, user, async (tx) => (await one<{ id: string }>(tx, "select public.save_progress_note($1,$2,$3) id", [a, p, content])).id);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@pn.test");
  coord = await createUser(db, "coord@pn.test");
  worker = await createUser(db, "worker@pn.test");
  worker2 = await createUser(db, "worker2@pn.test");
  adminB = await createUser(db, "admin@pnb.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Notes A", "14141414141")])).id);
  await asUser(db, adminB, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("Notes B", "15151515151")]));
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Wes','W','cleared') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Oli','O','cleared') returning id", [org, worker2])).id;
    pat = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01') returning id", [org])).id;
    otherPat = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Quinn','Q','1990-01-01') returning id", [org])).id;
  });
  shift = (await one<{ id: string }>(db, "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, contact_user_id) values ($1,'Afternoon','community_access','open', now() - interval '3 hours', now() - interval '1 hour', $2) returning id", [org, coord])).id;
  await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, shift, pat]);
  assignment = (await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id", [org, shift, emp])).id;
  assignment2 = (await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'offered') returning id", [org, shift, emp2])).id;
  const future = (await one<{ id: string }>(db, "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Later','other','open', now() + interval '2 days', now() + interval '2 days 2 hours') returning id", [org])).id;
  await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, future, pat]);
  futureAssignment = (await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id", [org, future, emp])).id;
}, 60_000);

describe("sections", () => {
  it("every organisation starts with the 14 standard sections; only administrators change them", async () => {
    expect(await rows(worker, "select code from public.progress_note_sections where organisation_id = $1", [org])).toHaveLength(14);
    // A coordinator's update matches no rows (administrators only).
    await asUser(db, coord, (tx) => tx.query("update public.progress_note_sections set required = true where organisation_id = $1", [org]));
    expect((await rows<{ n: number }>(admin, "select count(*)::int n from public.progress_note_sections where organisation_id = $1 and required", [org]))[0].n).toBe(2);
  });
});

describe("drafts", () => {
  it("a confirmed worker creates one draft per participant; unknown sections are dropped", async () => {
    const id = await save(worker, assignment, pat, { presentation: "Smiling, chatty on arrival.", invented_field: "x", activities: "  " });
    const again = await save(worker, assignment, pat, { presentation: "Smiling and chatty on arrival.", activities: "Walked to the library." });
    expect(again).toBe(id);
    const n = (await rows<{ status: string; content: Record<string, string> }>(worker, "select status, content from public.progress_notes where id = $1", [id]))[0];
    expect(n.status).toBe("draft");
    expect(n.content).toEqual({ presentation: "Smiling and chatty on arrival.", activities: "Walked to the library." });
  });

  it("rejects offered workers, other participants, future shifts and other people's allocations", async () => {
    await expect(save(worker2, assignment2, pat, { presentation: "x" })).rejects.toThrow(/confirmed workers/);
    await expect(save(worker, assignment, otherPat, { presentation: "x" })).rejects.toThrow(/not on the shift/);
    await expect(save(worker, futureAssignment, pat, { presentation: "x" })).rejects.toThrow(/once the shift has started/);
    await expect(save(worker2, assignment, pat, { presentation: "x" })).rejects.toThrow(/not found/);
  });

  it("only the author and managers can read a note; never another provider or another worker", async () => {
    expect(await rows(worker, "select 1 from public.progress_notes")).toHaveLength(1);
    expect(await rows(worker2, "select 1 from public.progress_notes")).toHaveLength(0);
    expect(await rows(coord, "select 1 from public.progress_notes")).toHaveLength(1);
    expect(await rows(adminB, "select 1 from public.progress_notes")).toHaveLength(0);
    await fails(worker, "update public.progress_notes set status = 'approved'", [], /permission denied/);
  });
});

describe("submission and review", () => {
  let note: string;
  beforeAll(async () => {
    note = (await rows<{ id: string }>(worker, "select id from public.progress_notes"))[0].id;
  });

  it("required sections must be filled before submitting", async () => {
    await save(worker, assignment, pat, { presentation: "Smiling and chatty on arrival." });
    await fails(worker, "select public.submit_progress_note($1)", [note], /Activities completed/);
    await save(worker, assignment, pat, { presentation: "Smiling and chatty on arrival.", activities: "Walked to the library." });
    await asUser(db, worker, (tx) => tx.query("select public.submit_progress_note($1)", [note]));
    const n = (await rows<{ status: string; submitted_at: string }>(coord, "select status, submitted_at from public.progress_notes where id = $1", [note]))[0];
    expect(n.status).toBe("submitted");
    expect(n.submitted_at).toBeTruthy();
    expect(await rows(coord, "select 1 from public.notifications where type = 'note_submitted'")).toHaveLength(1);
  });

  it("submitted notes can't be overwritten — not through the draft function, not directly", async () => {
    await expect(save(worker, assignment, pat, { presentation: "Rewritten" })).rejects.toThrow(/Add an amendment/);
    await expect(db.query("update public.progress_notes set content = '{\"presentation\":\"x\"}' where id = $1", [note])).rejects.toThrow(/only be changed by an amendment/);
  });

  it("a coordinator returns a note for clarification; the worker fixes and resubmits; the coordinator approves", async () => {
    await fails(worker, "select public.return_progress_note($1,'Please add more detail')", [note], /not found/);
    await asUser(db, coord, (tx) => tx.query("select public.return_progress_note($1,'Which library, and how long were you there?')", [note]));
    expect(await rows(worker, "select 1 from public.notifications where type = 'note_returned'")).toHaveLength(1);
    await save(worker, assignment, pat, { presentation: "Smiling and chatty on arrival.", activities: "Walked to Dandenong library; stayed about an hour." });
    await asUser(db, worker, (tx) => tx.query("select public.submit_progress_note($1)", [note]));
    await asUser(db, coord, (tx) => tx.query("select public.approve_progress_note($1)", [note]));
    const acts = await rows<{ action: string }>(worker, "select action from public.progress_note_activity where note_id = $1 order by id", [note]);
    expect(acts.map((a) => a.action)).toEqual(["submitted", "returned", "resubmitted", "approved"]);
  });

  it("amendments keep the previous text, need a reason, and notify the other side", async () => {
    await fails(worker, "select public.amend_progress_note($1,$2,'typo')", [note, { presentation: "x", activities: "y" }], /reason/);
    await asUser(db, worker, (tx) =>
      tx.query("select public.amend_progress_note($1,$2,'Corrected the library name')", [note, {
        presentation: "Smiling and chatty on arrival.",
        activities: "Walked to Doveton library; stayed about an hour.",
      }]));
    const am = await rows<{ previous_content: Record<string, string>; new_content: Record<string, string>; amended_by: string; from_version: number }>(
      coord, "select previous_content, new_content, amended_by, from_version from public.progress_note_amendments where note_id = $1", [note]);
    expect(am).toHaveLength(1);
    expect(am[0].previous_content.activities).toMatch(/Dandenong/);
    expect(am[0].new_content.activities).toMatch(/Doveton/);
    expect(am[0].amended_by).toBe(worker);
    expect(am[0].from_version).toBe(1);
    const n = (await rows<{ version: number; status: string }>(coord, "select version, status from public.progress_notes where id = $1", [note]))[0];
    expect(n).toEqual({ version: 2, status: "approved" });
    expect(await rows(coord, "select 1 from public.notifications where type = 'note_amended'")).toHaveLength(1);
    // An amendment can't empty a required section.
    await fails(worker, "select public.amend_progress_note($1,$2,'Removing activities')", [note, { presentation: "Smiling." }], /required section/);
  });
});

describe("settings", () => {
  it("only administrators change approval and the AI assistant flag (which is off by default)", async () => {
    expect((await rows<{ ai: boolean }>(admin, "select ai_note_assistant_enabled ai from public.organisations where id = $1", [org]))[0].ai).toBe(false);
    await fails(coord, "select public.set_note_settings($1, true, true)", [org], /do not have permission/);
    await asUser(db, admin, (tx) => tx.query("select public.set_note_settings($1, true, null)", [org]));
    const o = (await rows<{ a: boolean; ai: boolean }>(admin, "select notes_require_approval a, ai_note_assistant_enabled ai from public.organisations where id = $1", [org]))[0];
    expect(o).toEqual({ a: true, ai: false });
  });
});
