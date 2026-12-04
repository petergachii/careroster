/**
 * 1.1.4 Location access: access limited to particular houses/branches.
 * Default is all locations, so existing members are unaffected.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, hm: string, otherAdmin: string, newbie: string;
let org: string, otherOrg: string;
let houseA: string, houseB: string, otherLoc: string;
let p1: string, p2: string, p3: string, e1: string, e2: string;
let s1: string, s2: string, s3: string;
let hmRole: string, workerRole: string, mHm: string, mCoord: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const ids = async (user: string, sql: string, p: unknown[] = []) =>
  (await asUser(db, user, async (tx) => (await tx.query<{ id: string }>(sql, p)).rows)).map((r) => r.id).sort();
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);
const shiftPayload = (loc: string | null, title = "New") => ({
  title,
  category: "other",
  status: "open",
  date: "2030-01-10",
  start_time: "09:00",
  end_time: "12:00",
  service_location_id: loc ?? "",
});

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@s.test");
  coord = await createUser(db, "coord@s.test");
  hm = await createUser(db, "hm@s.test", "Harper Manager");
  otherAdmin = await createUser(db, "admin@other.test");
  newbie = await createUser(db, "newbie@s.test", "Nova Worker");
  org = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Scoped Care", "77777777777")])).id,
  );
  otherOrg = await asUser(db, otherAdmin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other Care", "88888888888")])).id,
  );
  const loc = async (o: string, name: string) =>
    (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home') returning id", [o, name])).id;
  houseA = await loc(org, "House A");
  houseB = await loc(org, "House B");
  otherLoc = await loc(otherOrg, "Elsewhere");

  const part = async (name: string, l: string | null) => {
    const id = (await one<{ id: string }>(db, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,$2,'P','1990-01-01') returning id", [org, name])).id;
    await db.query("insert into public.participant_sensitive_info (organisation_id, participant_id) values ($1,$2)", [org, id]);
    if (l) await db.query("insert into public.participant_locations (organisation_id, participant_id, location_id) values ($1,$2,$3)", [org, id, l]);
    return id;
  };
  p1 = await part("Pia", houseA);
  p2 = await part("Quinn", houseB);
  p3 = await part("Rae", null);
  const emp = async (name: string, l: string) => {
    const id = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, ndis_screening_status) values ($1,$2,'E','cleared') returning id", [org, name])).id;
    await db.query("insert into public.employee_locations (organisation_id, employee_id, location_id) values ($1,$2,$3)", [org, id, l]);
    return id;
  };
  e1 = await emp("Ash", houseA);
  e2 = await emp("Blair", houseB);
  const shift = async (l: string | null, participant: string) => {
    const id = (await one<{ id: string }>(db,
      "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, service_location_id) values ($1,'S','other','open', now() + interval '3 days', now() + interval '3 days 4 hours', $2) returning id",
      [org, l])).id;
    await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, id, participant]);
    return id;
  };
  s1 = await shift(houseA, p1);
  s2 = await shift(houseB, p2);
  s3 = await shift(null, p3);

  hmRole = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_role($1,'House manager',null,'coordinator',null) as id", [org])).id,
  );
  await asUser(db, admin, (tx) =>
    tx.query("select public.set_role_permissions($1,$2)", [
      hmRole,
      ["shifts.view_all", "shifts.manage", "shifts.allocate", "participants.view", "participants.view_sensitive", "employees.view", "attendance.view_all", "notes.view_all", "users.manage"],
    ]),
  );
  workerRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [org])).id;
  const coordRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'coordinator'", [org])).id;
  mCoord = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'coordinator',$3) returning id", [org, coord, coordRole])).id;
  mHm = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'coordinator',$3) returning id", [org, hm, hmRole])).id;
  await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));
}, 90_000);

describe("default is all locations", () => {
  it("existing and new members are unrestricted unless limited", async () => {
    expect((await one<{ s: boolean }>(db, "select scope_all s from public.organisation_memberships where id = $1", [mCoord])).s).toBe(true);
    expect(await ids(coord, "select id from public.shifts where organisation_id = $1", [org])).toEqual([s1, s2, s3].sort());
    expect(await ids(coord, "select id from public.participants where organisation_id = $1", [org])).toEqual([p1, p2, p3].sort());
  });
});

describe("a location-limited manager", () => {
  it("sees only the shifts, participants and employees of their locations", async () => {
    expect(await ids(hm, "select id from public.shifts where organisation_id = $1", [org])).toEqual([s1]);
    expect(await ids(hm, "select id from public.participants where organisation_id = $1", [org])).toEqual([p1]);
    expect(await ids(hm, "select id from public.employees where organisation_id = $1", [org])).toEqual([e1]);
    expect(await ids(hm, "select participant_id as id from public.participant_sensitive_info where organisation_id = $1", [org])).toEqual([p1]);
    expect(await ids(hm, "select shift_id as id from public.shift_participants where organisation_id = $1", [org])).toEqual([s1]);
  });

  it("can roster only at their locations, and cannot move a shift elsewhere", async () => {
    await asUser(db, hm, (tx) => tx.query("select public.save_shift($1,$2)", [org, shiftPayload(houseA)]));
    await fails(hm, "select public.save_shift($1,$2)", [org, shiftPayload(houseB)], /your own locations/);
    await fails(hm, "select public.save_shift($1,$2)", [org, shiftPayload(null)], /your own locations/);
    await fails(hm, "select public.save_shift($1,$2)", [org, { ...shiftPayload(houseB), id: s1 }], /your own locations/);
    await fails(hm, "select public.cancel_shift($1,'x')", [s2], /not found/i);
    const upd = await asUser(db, hm, async (tx) => (await tx.query("update public.shifts set title = 'Moved' where id = $1 returning id", [s2])).rows);
    expect(upd).toHaveLength(0);
  });

  it("can allocate only workers from their locations", async () => {
    const suggested = await asUser(db, hm, async (tx) => (await tx.query<{ employee_id: string }>("select employee_id from public.suggest_workers($1)", [s1])).rows);
    expect(suggested.map((r) => r.employee_id)).toEqual([e1]);
    await fails(hm, "select public.assign_worker($1,$2,'offer',null)", [s1, e2], /Employee not found/);
    // A worker from their own house passes the scope check (any remaining
    // message is about scheduling, e.g. no availability recorded).
    const err = await asUser(db, hm, (tx) => tx.query("select public.assign_worker($1,$2,'offer',null)", [s1, e1])).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(err ?? "").not.toMatch(/not found/i);
  });

  it("organisation-level settings are not affected by location scope", async () => {
    // users.manage is organisation-level: they can see the member list.
    const members = await asUser(db, hm, async (tx) => (await tx.query("select membership_id from public.list_members($1)", [org])).rows);
    expect(members.length).toBeGreaterThan(1);
  });
});

describe("no widening of access", () => {
  it("a limited manager cannot give all-locations access or locations they do not have", async () => {
    const mW = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3) returning id", [
      org,
      await createUser(db, "w1@s.test"),
      workerRole,
    ])).id;
    await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mW, [houseA]]));
    await fails(hm, "select public.set_member_scope($1,true,'{}')", [mW], /your own locations/);
    await fails(hm, "select public.set_member_scope($1,false,$2)", [mW, [houseA, houseB]], /your own locations/);
    await asUser(db, hm, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mW, [houseA]]));
  });

  it("a limited manager cannot change someone with wider access, or themselves", async () => {
    await fails(hm, "select public.set_member_scope($1,false,$2)", [mCoord, [houseA]], /greater than yours/);
    await fails(hm, "update public.organisation_memberships set status = 'suspended' where id = $1", [mCoord], /greater than yours/);
    await fails(hm, "select public.set_member_scope($1,true,'{}')", [mHm], /your own access/);
  });

  it("locations from another organisation are refused", async () => {
    await fails(admin, "select public.set_member_scope($1,false,$2)", [mHm, [otherLoc]], /Location not found/);
    await fails(otherAdmin, "select public.set_member_scope($1,true,'{}')", [mHm], /not found/);
  });
});

describe("invitations carry location access", () => {
  it("a limited manager's invitation starts limited to their locations and is applied on joining", async () => {
    const token = await asUser(db, hm, async (tx) =>
      (await one<{ t: string }>(tx, "select public.create_role_invitation($1,'newbie@s.test',$2,null) as t", [org, workerRole])).t,
    );
    const inv = await one<{ scope_all: boolean; scope_location_ids: string[] }>(
      db,
      "select scope_all, scope_location_ids from public.invitations where token_hash = private.hash_token($1)",
      [token],
    );
    expect(inv).toEqual({ scope_all: false, scope_location_ids: [houseA] });
    const id = (await one<{ id: string }>(db, "select id from public.invitations where token_hash = private.hash_token($1)", [token])).id;
    await fails(hm, "select public.set_invitation_scope($1,true,'{}')", [id], /your own locations/);

    await asUser(db, newbie, (tx) => tx.query("select public.accept_invitation($1)", [token]));
    const access = await asUser(db, newbie, async (tx) => (await one<{ location_ids: string[] }>(tx, "select location_ids from public.my_access()")).location_ids);
    expect(access).toEqual([houseA]);
    // Their new employee record belongs to House A, so the house manager sees them.
    const emp = (await one<{ id: string }>(db, "select id from public.employees where user_id = $1", [newbie])).id;
    expect(await ids(hm, "select id from public.employees where id = $1", [emp])).toEqual([emp]);
  });

  it("returning to all locations restores full access", async () => {
    await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,true,'{}')", [mHm]));
    expect(await ids(hm, "select id from public.shifts where organisation_id = $1", [org])).toHaveLength(4);
    await asUser(db, admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));
  });
});
