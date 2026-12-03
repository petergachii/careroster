/**
 * Worker visibility rules after the set-based policy rewrite (migration 0011).
 * These pin the edge cases: declined offers, suspended memberships, the
 * participant visibility window and unfiltered reads across tenants.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, worker: string, adminB: string;
let org: string, orgB: string, emp: string, participant: string, oldParticipant: string, shift: string, assignment: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const count = async (user: string, sql: string, p: unknown[] = []) =>
  asUser(db, user, async (tx) => (await one<{ n: number }>(tx, `select count(*)::int n from (${sql}) q`, p)).n);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@v.test");
  worker = await createUser(db, "worker@v.test");
  adminB = await createUser(db, "admin@vb.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Visible A", "33333333333")])).id);
  orgB = await asUser(db, adminB, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Visible B", "44444444444")])).id);

  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'support_worker')", [org, worker]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Val','V','cleared','2030-01-01') returning id", [org, worker])).id;
    participant = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','Now','1990-01-01') returning id", [org])).id;
    oldParticipant = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Old','Past','1990-01-01') returning id", [org])).id;
    shift = (await one<{ id: string }>(tx, "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Soon','other','open', now() + interval '2 days', now() + interval '2 days 3 hours') returning id", [org])).id;
    await tx.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, shift, participant]);
  });
  await asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'offer','Testing visibility')", [shift, emp]));
  assignment = (await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1 and employee_id = $2", [shift, emp])).id;

  // A shift 90 days ago with another participant, allocated directly (setup only).
  const old = await one<{ id: string }>(db, "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Old','other','accepted', now() - interval '90 days', now() - interval '90 days' + interval '2 hours') returning id", [org]);
  await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, old.id, oldParticipant]);
  await db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted')", [org, old.id, emp]);

  // Provider B has its own shift; the worker must never see it.
  await asUser(db, adminB, (tx) => tx.query("insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'B shift','other','open', now() + interval '1 day', now() + interval '1 day 2 hours')", [orgB]));
}, 60_000);

describe("worker visibility", () => {
  it("an offered worker sees the shift and the participant's basic profile", async () => {
    expect(await count(worker, "select id from public.shifts where id = $1", [shift])).toBe(1);
    expect(await count(worker, "select id from public.participants where id = $1", [participant])).toBe(1);
  });

  it("unfiltered reads return only the worker's own shifts, never another provider's", async () => {
    const titles = await asUser(db, worker, async (tx) => (await tx.query<{ title: string }>("select title from public.shifts order by title")).rows.map((r) => r.title));
    expect(titles).toEqual(["Old", "Soon"]);
  });

  it("participants from shifts outside the 30-day window are not visible", async () => {
    expect(await count(worker, "select id from public.participants where id = $1", [oldParticipant])).toBe(0);
  });

  it("declining the offer removes access to the shift and the participant", async () => {
    await asUser(db, worker, (tx) => tx.query("select public.respond_to_shift_offer($1, false, 'Not available')", [assignment]));
    expect(await count(worker, "select id from public.shifts where id = $1", [shift])).toBe(0);
    expect(await count(worker, "select id from public.participants where id = $1", [participant])).toBe(0);
    // The worker can still see their own (declined) allocation record.
    expect(await count(worker, "select id from public.shift_assignments where id = $1", [assignment])).toBe(1);
  });

  it("a suspended membership loses access to everything in that organisation", async () => {
    await asUser(db, admin, (tx) => tx.query("update public.organisation_memberships set status = 'suspended' where organisation_id = $1 and user_id = $2", [org, worker]));
    expect(await count(worker, "select id from public.shifts")).toBe(0);
    expect(await count(worker, "select id from public.shift_assignments")).toBe(0);
    expect(await count(worker, "select id from public.participants")).toBe(0);
  });
});
