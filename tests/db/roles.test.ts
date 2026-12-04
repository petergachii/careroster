/**
 * Custom roles and permissions (1.1.0).
 *
 * - Built-in roles reproduce the old administrator / coordinator / worker access.
 * - Custom roles are enforced by the database, not just the menus.
 * - Nobody can hand out access they do not hold themselves.
 * - Roles never cross organisations.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  asUser,
  createTestDb,
  createUser,
  orgPayload,
  type Db,
} from "./harness";
import { PERMISSIONS } from "../../src/lib/auth/permissions";

let db: Db;
let admin: string,
  coord: string,
  viewer: string,
  hr: string,
  people: string,
  worker: string,
  adminB: string,
  invitee: string;
let org: string, orgB: string;
let roles: Record<string, string>;
let rosterViewer: string, hrRole: string, peopleRole: string, roleB: string;
let shift: string;
let mPeople: string, mAdmin: string, mWorker: string, mCoord: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) =>
  (await tx.query<T>(sql, p)).rows[0];
const q = <T>(user: string, sql: string, p: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);

const createRole = (
  as: string,
  name: string,
  base = "coordinator",
  copy: string | null = null,
) =>
  asUser(
    db,
    as,
    async (tx) =>
      (
        await one<{ id: string }>(
          tx,
          "select public.create_role($1,$2,null,$3,$4) as id",
          [org, name, base, copy],
        )
      ).id,
  );
const setPerms = (as: string, role: string, keys: string[]) =>
  asUser(db, as, (tx) =>
    tx.query("select public.set_role_permissions($1,$2)", [role, keys]),
  );

async function member(userId: string, roleId: string) {
  return (
    await one<{ id: string }>(
      db,
      "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'coordinator',$3) returning id",
      [org, userId, roleId],
    )
  ).id;
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@r.test");
  coord = await createUser(db, "coord@r.test");
  viewer = await createUser(db, "viewer@r.test");
  hr = await createUser(db, "hr@r.test");
  people = await createUser(db, "people@r.test");
  worker = await createUser(db, "worker@r.test");
  adminB = await createUser(db, "admin@b.test");
  invitee = await createUser(db, "invitee@r.test");
  org = await asUser(
    db,
    admin,
    async (tx) =>
      (
        await one<{ id: string }>(
          tx,
          "select public.create_organisation($1) as id",
          [orgPayload("Roles Co", "33333333333")],
        )
      ).id,
  );
  orgB = await asUser(
    db,
    adminB,
    async (tx) =>
      (
        await one<{ id: string }>(
          tx,
          "select public.create_organisation($1) as id",
          [orgPayload("Other Co", "44444444444")],
        )
      ).id,
  );
  const rs = (
    await db.query<{ system_key: string; id: string }>(
      "select system_key, id from public.roles where organisation_id = $1",
      [org],
    )
  ).rows;
  roles = Object.fromEntries(rs.map((r) => [r.system_key, r.id]));
  roleB = (
    await one<{ id: string }>(
      db,
      "select id from public.roles where organisation_id = $1 and system_key = 'coordinator'",
      [orgB],
    )
  ).id;

  rosterViewer = await createRole(admin, "Roster viewer");
  await setPerms(admin, rosterViewer, ["shifts.view_all"]);
  hrRole = await createRole(admin, "HR officer");
  await setPerms(admin, hrRole, ["employees.view", "employees.manage"]);
  peopleRole = await createRole(admin, "People manager");
  await setPerms(admin, peopleRole, [
    "users.manage",
    "roles.manage",
    "employees.view",
  ]);

  mCoord = await member(coord, roles.coordinator);
  await member(viewer, rosterViewer);
  await member(hr, hrRole);
  mPeople = await member(people, peopleRole);
  mWorker = await member(worker, roles.support_worker);
  mAdmin = (
    await one<{ id: string }>(
      db,
      "select id from public.organisation_memberships where organisation_id = $1 and user_id = $2",
      [org, admin],
    )
  ).id;

  await db.query(
    "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01')",
    [org],
  );
  shift = (
    await one<{ id: string }>(
      db,
      "insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Day','other','open', now() + interval '1 day', now() + interval '1 day 3 hours') returning id",
      [org],
    )
  ).id;
}, 60_000);

describe("built-in roles", () => {
  it("the app's permission list matches the database catalogue", async () => {
    const keys = (
      await db.query<{ key: string }>(
        "select key from public.permissions order by key",
      )
    ).rows.map((r) => r.key);
    expect(keys).toEqual([...PERMISSIONS].sort());
  });

  it("system roles grant exactly what the fixed roles granted before 1.1.0 (plus the new modules)", async () => {
    const perms = async (role: string) =>
      (
        await db.query<{ k: string }>(
          "select permission_key k from public.role_permissions where role_id = $1 order by 1",
          [role],
        )
      ).rows.map((r) => r.k);
    const managerCommon = [
      "participants.view",
      "participants.manage",
      "participants.view_sensitive",
      "employees.view",
      "shifts.view_all",
      "shifts.manage",
      "shifts.allocate",
      "availability.view_all",
      "leave.approve",
    ];
    // New in 1.1.0: modules that previously used the manager check directly.
    const managerModules = [
      "attendance.view_all",
      "attendance.manage",
      "checklists.view_results",
      "notes.view_all",
      "notes.review",
    ];
    // New in 1.1.5: employee documents (restricted documents and categories stay with administrators).
    const documentModules = ["documents.view", "documents.upload", "documents.review"];
    // New in 1.1.7: house teams and staffing.
    const houseModules = ["houses.manage"];
    expect(await perms(roles.coordinator)).toEqual(
      [...managerCommon, ...managerModules, ...documentModules, ...houseModules].sort(),
    );
    expect(await perms(roles.support_worker)).toEqual([
      "availability.manage_own",
      "shifts.respond",
    ]);
    expect(await perms(roles.administrator)).toEqual(
      PERMISSIONS.filter((p) => p !== "shifts.respond").sort(),
    );
  });

  it("every organisation gets the three system roles, and existing members keep their access", async () => {
    expect(Object.keys(roles).sort()).toEqual([
      "administrator",
      "coordinator",
      "support_worker",
    ]);
    const m = await one<{ role: string; role_id: string }>(
      db,
      "select role, role_id from public.organisation_memberships where id = $1",
      [mAdmin],
    );
    expect(m).toEqual({ role: "administrator", role_id: roles.administrator });
    const coordPerms = await q<{ k: string }>(
      coord,
      "select private.my_permissions($1) k",
      [org],
    );
    expect(coordPerms.map((r) => r.k)).toContain("shifts.manage");
    expect(coordPerms.map((r) => r.k)).not.toContain("users.manage");
  });

  it("the Administrator role cannot be edited, renamed or deactivated", async () => {
    await fails(
      admin,
      "select public.set_role_permissions($1,$2)",
      [roles.administrator, ["shifts.view_all"]],
      /cannot be edited/,
    );
    await fails(
      admin,
      "select public.update_role($1,'Boss')",
      [roles.administrator],
      /cannot be renamed/,
    );
    await fails(
      admin,
      "select public.set_role_active($1,false)",
      [roles.support_worker],
      /cannot be deactivated/,
    );
  });

  it("changing only the legacy role column moves the member to the matching system role", async () => {
    await asUser(db, admin, (tx) =>
      tx.query(
        "update public.organisation_memberships set role = 'support_worker' where id = $1",
        [mCoord],
      ),
    );
    expect(
      (
        await one<{ role_id: string }>(
          db,
          "select role_id from public.organisation_memberships where id = $1",
          [mCoord],
        )
      ).role_id,
    ).toBe(roles.support_worker);
    await asUser(db, admin, (tx) =>
      tx.query("select public.assign_member_role($1,$2)", [
        mCoord,
        roles.coordinator,
      ]),
    );
    expect(
      (
        await one<{ role: string }>(
          db,
          "select role from public.organisation_memberships where id = $1",
          [mCoord],
        )
      ).role,
    ).toBe("coordinator");
  });
});

describe("custom roles are enforced by the database", () => {
  it("only people with roles.manage can create roles or change permissions", async () => {
    await fails(
      coord,
      "select public.create_role($1,'Sneaky',null,'coordinator',null)",
      [org],
      /permission to manage roles/,
    );
    await fails(
      coord,
      "select public.set_role_permissions($1,$2)",
      [rosterViewer, ["shifts.manage"]],
      /Role not found/,
    );
  });

  it("custom roles cannot use the Administrator base", async () => {
    await fails(
      admin,
      "select public.create_role($1,'Fake admin',null,'administrator',null)",
      [org],
      /manager workspace or the worker app/,
    );
  });

  it("a roster viewer can read shifts but not create, edit or allocate them", async () => {
    expect(
      await q(viewer, "select id from public.shifts where id = $1", [shift]),
    ).toHaveLength(1);
    await fails(viewer, "select public.cancel_shift($1, 'no')", [shift]);
    const upd = await q(
      viewer,
      "update public.shifts set title = 'Hacked' where id = $1 returning id",
      [shift],
    );
    expect(upd).toHaveLength(0);
    await fails(
      viewer,
      "select * from public.suggest_workers($1)",
      [shift],
      /not found/i,
    );
    // ...and sees no participants, because the role does not grant participants.view.
    expect(
      await q(
        viewer,
        "select id from public.participants where organisation_id = $1",
        [org],
      ),
    ).toHaveLength(0);
  });

  it("an HR role manages employees but cannot see participants or the roster", async () => {
    const e = await q<{ id: string }>(
      hr,
      "insert into public.employees (organisation_id, first_name, last_name) values ($1,'New','Hire') returning id",
      [org],
    );
    expect(e).toHaveLength(1);
    expect(
      await q(
        hr,
        "select id from public.participants where organisation_id = $1",
        [org],
      ),
    ).toHaveLength(0);
    expect(
      await q(hr, "select id from public.shifts where organisation_id = $1", [
        org,
      ]),
    ).toHaveLength(0);
  });

  it("removing a permission takes effect immediately", async () => {
    await setPerms(admin, rosterViewer, []);
    expect(
      await q(viewer, "select id from public.shifts where id = $1", [shift]),
    ).toHaveLength(0);
    await setPerms(admin, rosterViewer, ["shifts.view_all"]);
    expect(
      await q(viewer, "select id from public.shifts where id = $1", [shift]),
    ).toHaveLength(1);
  });

  it("roles and role permissions cannot be written directly", async () => {
    await fails(
      admin,
      "insert into public.roles (organisation_id, name, base_role) values ($1,'Direct','coordinator')",
      [org],
    );
    await fails(
      admin,
      "insert into public.role_permissions (organisation_id, role_id, permission_key) values ($1,$2,'users.manage')",
      [org, rosterViewer],
    );
  });
});

describe("no privilege escalation", () => {
  it("cannot give anyone a role with permissions the giver does not hold", async () => {
    await fails(
      people,
      "select public.assign_member_role($1,$2)",
      [mWorker, roles.administrator],
      /permissions you hold/,
    );
    await fails(
      people,
      "select public.assign_member_role($1,$2)",
      [mWorker, roles.coordinator],
      /permissions you hold/,
    );
    await fails(
      people,
      "update public.organisation_memberships set role_id = $2 where id = $1",
      [mWorker, roles.coordinator],
      /permissions you hold/,
    );
    await fails(
      people,
      "update public.organisation_memberships set role = 'administrator' where id = $1",
      [mWorker],
      /permissions you hold/,
    );
  });

  it("cannot change, suspend or remove someone with more access", async () => {
    // A second administrator, so the last-administrator guard is not what stops it.
    const admin2 = await createUser(db, "admin2@r.test");
    await member(admin2, roles.administrator);
    await fails(
      people,
      "update public.organisation_memberships set status = 'suspended' where id = $1",
      [mAdmin],
      /greater than yours/,
    );
    await fails(
      people,
      "delete from public.organisation_memberships where id = $1",
      [mAdmin],
      /greater than yours/,
    );
  });

  it("can only grant permissions they hold, and cannot edit their own role", async () => {
    const r = await createRole(people, "Helpers");
    await expect(setPerms(people, r, ["employees.view"])).resolves.toBeTruthy();
    await expect(setPerms(people, r, ["shifts.manage"])).rejects.toThrow(
      /permissions you hold/,
    );
    await expect(
      setPerms(people, peopleRole, [
        "users.manage",
        "roles.manage",
        "employees.view",
        "shifts.manage",
      ]),
    ).rejects.toThrow(/your own role/);
    await expect(
      createRole(people, "Admin copy", "coordinator", roles.administrator),
    ).rejects.toThrow(/permissions you hold/);
  });

  it("cannot invite people to a role with more access", async () => {
    await fails(
      people,
      "select public.create_invitation($1,'boss@x.test','administrator',null)",
      [org],
      /permissions you hold/,
    );
    await fails(
      people,
      "select public.create_role_invitation($1,'c@x.test',$2,null)",
      [org, roles.coordinator],
      /permissions you hold/,
    );
  });

  it("cannot change their own role", async () => {
    await fails(
      people,
      "select public.assign_member_role($1,$2)",
      [mPeople, roles.support_worker],
      /your own role/,
    );
  });

  it("only an Administrator can grant the Administrator role", async () => {
    const full = await createRole(admin, "Everything");
    const all = (
      await db.query<{ key: string }>("select key from public.permissions")
    ).rows.map((r) => r.key);
    await setPerms(admin, full, all);
    await setPerms(admin, peopleRole, all);
    await fails(
      people,
      "select public.assign_member_role($1,$2)",
      [mWorker, roles.administrator],
      /permissions you hold/,
    );
    await setPerms(admin, peopleRole, [
      "users.manage",
      "roles.manage",
      "employees.view",
    ]);
  });
});

describe("session access", () => {
  it("my_access returns the signed-in user's role and permissions for their organisations only", async () => {
    const [row] = await q<{
      organisation_id: string;
      role_id: string;
      role_name: string;
      base_role: string;
      system_key: string | null;
      permissions: string[];
    }>(viewer, "select * from public.my_access()");
    expect(row).toMatchObject({
      organisation_id: org,
      role_id: rosterViewer,
      role_name: "Roster viewer",
      base_role: "coordinator",
      system_key: null,
    });
    expect(row.permissions).toEqual(["shifts.view_all"]);
    const [a] = await q<{ system_key: string; permissions: string[] }>(
      admin,
      "select * from public.my_access()",
    );
    expect(a.system_key).toBe("administrator");
    expect(
      await q(
        adminB,
        "select * from public.my_access() where organisation_id = $1",
        [org],
      ),
    ).toHaveLength(0);
  });

  it("the invitation page shows the role's name", async () => {
    const token = await asUser(
      db,
      admin,
      async (tx) =>
        (
          await one<{ t: string }>(
            tx,
            "select public.create_role_invitation($1,'later@r.test',$2,null) as t",
            [org, hrRole],
          )
        ).t,
    );
    const inv = await one<{ i: { role_name: string } }>(
      db,
      "select public.get_invitation($1) as i",
      [token],
    );
    expect(inv.i.role_name).toBe("HR officer");
  });
});

describe("tenant isolation", () => {
  it("roles of another organisation are invisible and cannot be assigned or edited", async () => {
    expect(
      await q(admin, "select id from public.roles where organisation_id = $1", [
        orgB,
      ]),
    ).toHaveLength(0);
    await fails(
      admin,
      "select public.assign_member_role($1,$2)",
      [mWorker, roleB],
      /Role not found/,
    );
    await fails(
      admin,
      "update public.organisation_memberships set role_id = $2 where id = $1",
      [mWorker, roleB],
      /Role not found/,
    );
    await fails(
      adminB,
      "select public.set_role_permissions($1,$2)",
      [rosterViewer, ["users.manage"]],
      /Role not found/,
    );
    await fails(
      adminB,
      "select public.create_role($1,'X',null,'coordinator',$2)",
      [orgB, rosterViewer],
      /Role not found/,
    );
    expect(
      await q(adminB, "select * from public.role_members($1)", [rosterViewer]),
    ).toHaveLength(0);
    expect(
      await q(adminB, "select * from public.role_history($1)", [rosterViewer]),
    ).toHaveLength(0);
  });
});

describe("deactivation, invitations and history", () => {
  it("a role in use cannot be deactivated; an unused one can, and can no longer be given out", async () => {
    await fails(
      admin,
      "select public.set_role_active($1,false)",
      [hrRole],
      /Move everyone off/,
    );
    const spare = await createRole(admin, "Spare");
    await asUser(db, admin, (tx) =>
      tx.query("select public.set_role_active($1,false)", [spare]),
    );
    await fails(
      admin,
      "select public.assign_member_role($1,$2)",
      [mWorker, spare],
      /deactivated/,
    );
    await fails(
      admin,
      "select public.create_role_invitation($1,'s@x.test',$2,null)",
      [org, spare],
      /deactivated/,
    );
  });

  it("an invitation to a custom role gives exactly that role's access", async () => {
    const token = await asUser(
      db,
      admin,
      async (tx) =>
        (
          await one<{ t: string }>(
            tx,
            "select public.create_role_invitation($1,'invitee@r.test',$2,null) as t",
            [org, rosterViewer],
          )
        ).t,
    );
    await asUser(db, invitee, (tx) =>
      tx.query("select public.accept_invitation($1)", [token]),
    );
    const m = await one<{ role: string; role_id: string }>(
      db,
      "select role, role_id from public.organisation_memberships where organisation_id = $1 and user_id = $2",
      [org, invitee],
    );
    expect(m).toEqual({ role: "coordinator", role_id: rosterViewer });
    expect(
      await q(invitee, "select id from public.shifts where id = $1", [shift]),
    ).toHaveLength(1);
    expect(
      await q(
        invitee,
        "select id from public.participants where organisation_id = $1",
        [org],
      ),
    ).toHaveLength(0);
  });

  it("records who changed a role's permissions and what changed", async () => {
    const r = await createRole(admin, "Audited");
    await setPerms(admin, r, ["shifts.view_all", "participants.view"]);
    await setPerms(admin, r, ["shifts.view_all"]);
    const h = await q<{
      action: string;
      added: string[];
      removed: string[];
      actor_name: string;
    }>(
      admin,
      "select action, added, removed, actor_name from public.role_history($1)",
      [r],
    );
    expect(h.map((x) => x.action)).toEqual([
      "permissions_changed",
      "permissions_changed",
      "created",
    ]);
    expect(h[0]).toMatchObject({
      added: [],
      removed: ["participants.view"],
      actor_name: "admin",
    });
    expect(h[1]).toMatchObject({
      added: ["participants.view", "shifts.view_all"],
      removed: [],
    });
  });
});
