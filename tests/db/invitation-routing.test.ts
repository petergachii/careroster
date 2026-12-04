/**
 * P0 (1.1.1): invited staff must join the inviting organisation, never be
 * pushed into creating their own. The server finds open invitations by the
 * signed-in user's verified email, so the journey no longer depends on a
 * `next` URL surviving sign-up, email confirmation or a later sign-in.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let adminA: string, adminB: string, newbie: string, existing: string, other: string, unverified: string;
let orgA: string, orgB: string, coordRoleA: string, workerRoleB: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) =>
  expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);

async function invite(as: string, org: string, email: string, role: string) {
  const token = await asUser(db, as, async (tx) =>
    (await one<{ t: string }>(tx, "select public.create_role_invitation($1,$2,$3,null) as t", [org, email, role])).t,
  );
  const id = (await one<{ id: string }>(db, "select id from public.invitations where token_hash = private.hash_token($1)", [token])).id;
  return { token, id };
}
type Mine = { id: string; organisation_id: string; organisation_name: string; role_name: string; already_member: boolean };
const mine = (user: string) => rows<Mine>(user, "select * from public.my_invitations()");
const orgCount = async () => Number((await one<{ n: string }>(db, "select count(*) n from public.organisations")).n);

beforeAll(async () => {
  db = await createTestDb();
  adminA = await createUser(db, "admin@a.test");
  adminB = await createUser(db, "admin@b.test");
  newbie = await createUser(db, "newbie@x.test");
  existing = await createUser(db, "existing@x.test");
  other = await createUser(db, "other@x.test");
  unverified = await createUser(db, "unverified@x.test");
  await db.query("update auth.users set email_confirmed_at = null where id = $1", [unverified]);
  orgA = await asUser(db, adminA, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id,
  );
  orgB = await asUser(db, adminB, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider B", "22222222222")])).id,
  );
  coordRoleA = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'coordinator'", [orgA])).id;
  workerRoleB = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [orgB])).id;
  // `existing` already works for Provider B.
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3)", [
    orgB,
    existing,
    workerRoleB,
  ]);
}, 60_000);

describe("finding invitations without the link", () => {
  it("a newly signed-up, verified employee sees their invitation (so routing sends them to it, not to onboarding)", async () => {
    const inv = await invite(adminA, orgA, "newbie@x.test", coordRoleA);
    const list = await mine(newbie);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: inv.id, organisation_id: orgA, organisation_name: "Provider A", role_name: "Rostering coordinator" });
  });

  it("nobody else sees it, and an unverified address sees nothing", async () => {
    await invite(adminA, orgA, "unverified@x.test", coordRoleA);
    expect(await mine(other)).toHaveLength(0);
    expect(await mine(adminB)).toHaveLength(0);
    expect(await mine(unverified)).toHaveLength(0);
  });
});

describe("accepting", () => {
  it("joins the inviting organisation with exactly the invited role, and creates no organisation", async () => {
    const [inv] = await mine(newbie);
    const before = await orgCount();
    const joined = await asUser(db, newbie, async (tx) =>
      (await one<{ o: string }>(tx, "select public.accept_invitation_by_id($1) as o", [inv.id])).o,
    );
    expect(joined).toBe(orgA);
    expect(await orgCount()).toBe(before);
    const m = await one<{ role: string; role_id: string; status: string }>(
      db,
      "select role, role_id, status from public.organisation_memberships where user_id = $1",
      [newbie],
    );
    expect(m).toEqual({ role: "coordinator", role_id: coordRoleA, status: "active" });
    const perms = await rows<{ k: string }>(newbie, "select private.my_permissions($1) k", [orgA]);
    expect(perms.map((p) => p.k)).toContain("shifts.manage");
    expect(perms.map((p) => p.k)).not.toContain("users.manage");
    // The dashboard opens on the organisation they just joined.
    const prof = await one<{ o: string }>(db, "select last_active_organisation_id o from public.user_profiles where id = $1", [newbie]);
    expect(prof.o).toBe(orgA);
    // Gone from their list once accepted.
    expect(await mine(newbie)).toHaveLength(0);
  });

  it("cannot be accepted twice, by anyone", async () => {
    const inv = await one<{ id: string }>(db, "select id from public.invitations where email = 'newbie@x.test'");
    await fails(newbie, "select public.accept_invitation_by_id($1)", [inv.id], /already been used/);
    await fails(other, "select public.accept_invitation_by_id($1)", [inv.id], /not found/);
    expect(Number((await one<{ n: string }>(db, "select count(*) n from public.organisation_memberships where user_id = $1", [newbie])).n)).toBe(1);
  });

  it("someone already in another organisation joins a second one without losing the first", async () => {
    const inv = await invite(adminA, orgA, "existing@x.test", coordRoleA);
    expect((await mine(existing)).map((i) => i.id)).toEqual([inv.id]);
    await asUser(db, existing, (tx) => tx.query("select public.accept_invitation_by_id($1)", [inv.id]));
    const ms = await db.query<{ organisation_id: string; role: string; status: string }>(
      "select organisation_id, role, status from public.organisation_memberships where user_id = $1 order by role",
      [existing],
    );
    expect(ms.rows).toEqual([
      { organisation_id: orgA, role: "coordinator", status: "active" },
      { organisation_id: orgB, role: "support_worker", status: "active" },
    ]);
  });

  it("refuses a different person, an unverified address, and expired or withdrawn invitations", async () => {
    const forOther = await invite(adminA, orgA, "other@x.test", coordRoleA);
    await fails(newbie, "select public.accept_invitation_by_id($1)", [forOther.id], /not found/);
    await fails(newbie, "select public.accept_invitation($1)", [forOther.token], /different email/);

    const forUnverified = await one<{ id: string }>(db, "select id from public.invitations where email = 'unverified@x.test'");
    await fails(unverified, "select public.accept_invitation_by_id($1)", [forUnverified.id], /Confirm your email/);

    await db.query("update public.invitations set expires_at = now() - interval '1 minute' where id = $1", [forOther.id]);
    expect(await mine(other)).toHaveLength(0);
    await fails(other, "select public.accept_invitation_by_id($1)", [forOther.id], /expired/);

    const again = await invite(adminA, orgA, "other@x.test", coordRoleA);
    await asUser(db, adminA, (tx) => tx.query("select public.revoke_invitation($1)", [again.id]));
    expect(await mine(other)).toHaveLength(0);
    await fails(other, "select public.accept_invitation_by_id($1)", [again.id], /not valid/);
    expect(await rows(other, "select * from public.organisation_memberships")).toHaveLength(0);
  });

  it("a role deactivated after inviting cannot be accepted", async () => {
    const temp = await asUser(db, adminA, async (tx) =>
      (await one<{ id: string }>(tx, "select public.create_role($1,'Temp',null,'coordinator',null) as id", [orgA])).id,
    );
    const inv = await invite(adminA, orgA, "other@x.test", temp);
    // Deactivating needs the open invitation gone, so force it for the test.
    await db.query("update public.roles set active = false where id = $1", [temp]);
    expect(await mine(other)).toHaveLength(0);
    await fails(other, "select public.accept_invitation_by_id($1)", [inv.id], /no longer available/);
  });

  it("the internal acceptance step cannot be called directly", async () => {
    const inv = await invite(adminA, orgA, "other@x.test", coordRoleA);
    await fails(other, "select private.complete_invitation($1,$2)", [inv.id, other]);
  });

  it("acceptance is recorded in the audit log", async () => {
    const a = await db.query<{ reason: string }>(
      "select reason from public.audit_logs where entity_type = 'organisation_memberships' and action = 'insert' and changes ->> 'user_id' = $1",
      [newbie],
    );
    expect(a.rows.map((r) => r.reason)).toContain("Invitation accepted");
  });
});

describe("independent sign-up is unchanged", () => {
  it("a verified user with no invitation has nothing pending (routing sends them to create an organisation)", async () => {
    const solo = await createUser(db, "solo@x.test");
    expect(await mine(solo)).toHaveLength(0);
    const org = await asUser(db, solo, async (tx) =>
      (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Solo Care", "33333333333")])).id,
    );
    const m = await one<{ role: string }>(db, "select role from public.organisation_memberships where user_id = $1 and organisation_id = $2", [solo, org]);
    expect(m.role).toBe("administrator");
  });
});
