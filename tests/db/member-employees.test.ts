/**
 * 1.1.3: an account (membership) and an employee record are separate. Staff
 * who join with a worker-app role must also appear in Employees so they can be
 * rostered; administrators can add any other member.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, adminB: string, coordUser: string;
let org: string, orgB: string, workerRole: string, coordRole: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);

async function join(email: string, role: string, name = "Sam Lee Worker") {
  const u = await createUser(db, email, name);
  const token = await asUser(db, admin, async (tx) =>
    (await one<{ t: string }>(tx, "select public.create_role_invitation($1,$2,$3,null) as t", [org, email, role])).t,
  );
  await asUser(db, u, (tx) => tx.query("select public.accept_invitation($1)", [token]));
  return u;
}
const employeeFor = (u: string) => db.query<{ id: string; first_name: string; last_name: string; email: string }>(
  "select id, first_name, last_name, email from public.employees where user_id = $1",
  [u],
);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@m.test");
  adminB = await createUser(db, "admin@other.test");
  org = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Members Co", "55555555555")])).id,
  );
  orgB = await asUser(db, adminB, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other Co", "66666666666")])).id,
  );
  workerRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [org])).id;
  coordRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'coordinator'", [org])).id;
}, 60_000);

describe("joining as a worker creates the employee record", () => {
  it("a support worker invited from Users appears in Employees, linked to their login", async () => {
    const u = await join("sam@m.test", workerRole);
    const e = await employeeFor(u);
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ first_name: "Sam", last_name: "Lee Worker", email: "sam@m.test" });
    const seen = await asUser(db, admin, async (tx) =>
      (await tx.query("select id from public.employees where organisation_id = $1 and user_id = $2", [org, u])).rows,
    );
    expect(seen).toHaveLength(1);
  });

  it("links an existing employee record with the same email instead of creating a duplicate", async () => {
    const existing = (await one<{ id: string }>(
      db,
      "insert into public.employees (organisation_id, first_name, last_name, email) values ($1,'Alex','Ng','Alex@M.test') returning id",
      [org],
    )).id;
    const u = await join("alex@m.test", workerRole, "Alex Ng");
    const e = await employeeFor(u);
    expect(e.rows.map((r) => r.id)).toEqual([existing]);
    expect(Number((await one<{ n: string }>(db, "select count(*) n from public.employees where lower(email) = 'alex@m.test'")).n)).toBe(1);
  });

  it("a one-word name still makes a valid record", async () => {
    const u = await join("mono@m.test", workerRole, "Mononym");
    expect((await employeeFor(u)).rows[0]).toMatchObject({ first_name: "Mononym", last_name: "-" });
  });

  it("people joining the manager workspace are not added automatically", async () => {
    coordUser = await join("coord@m.test", coordRole, "Casey Coord");
    expect((await employeeFor(coordUser)).rows).toHaveLength(0);
  });
});

describe("adding a member to Employees", () => {
  it("an administrator can add a member; doing it twice returns the same record", async () => {
    const m = (await one<{ id: string }>(db, "select id from public.organisation_memberships where user_id = $1", [coordUser])).id;
    const first = await asUser(db, admin, async (tx) => (await one<{ e: string }>(tx, "select public.add_member_as_employee($1) as e", [m])).e);
    const again = await asUser(db, admin, async (tx) => (await one<{ e: string }>(tx, "select public.add_member_as_employee($1) as e", [m])).e);
    expect(again).toBe(first);
    expect((await employeeFor(coordUser)).rows).toHaveLength(1);
    const listed = await asUser(db, admin, async (tx) =>
      (await one<{ employee_id: string }>(tx, "select employee_id from public.list_members($1) where user_id = $2", [org, coordUser])).employee_id,
    );
    expect(listed).toBe(first);
  });

  it("needs employees.manage and never crosses organisations", async () => {
    const m = (await one<{ id: string }>(db, "select id from public.organisation_memberships where user_id = $1", [coordUser])).id;
    await fails(coordUser, "select public.add_member_as_employee($1)", [m], /not found/);
    await fails(adminB, "select public.add_member_as_employee($1)", [m], /not found/);
    expect((await db.query("select 1 from public.employees where organisation_id = $1", [orgB])).rows).toHaveLength(0);
  });

  it("the internal helper cannot be called directly", async () => {
    await fails(admin, "select private.ensure_employee_for_member($1,$2)", [org, admin]);
  });
});
