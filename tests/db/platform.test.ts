/**
 * Platform foundation (1.2.0, Release A).
 *
 * - Membership rows can't be repointed at another person or organisation
 *   (the escalation found in the 1.2.0 assessment).
 * - Platform roles exist only in the private schema, need MFA (aal2) for every
 *   platform function, can't come from organisation roles or sign-up, and the
 *   first superadmin comes only from the operator bootstrap.
 * - Suspension pauses every active membership, restores exactly those on
 *   reactivation, keeps all data and is audited in both logs.
 * - Platform views are aggregate only; the platform audit log is append-only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, asUserMfa, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let abcAdmin: string, abcAdmin2: string, abcHr: string, abcWorker: string, alt: string;
let sunAdmin: string, platform: string, support: string, readonly: string, stranger: string;
let abc: string, sun: string, adminRole: string, hrRole: string;
let mAdmin2: string, mWorker: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows;

beforeAll(async () => {
  db = await createTestDb();
  [abcAdmin, abcAdmin2, abcHr, abcWorker, alt, sunAdmin, platform, support, readonly, stranger] = await Promise.all(
    ["admin@abc.test", "admin2@abc.test", "hr@abc.test", "worker@abc.test", "alt@abc.test", "admin@sun.test",
     "ops@careroster.test", "support@careroster.test", "viewer@careroster.test", "stranger@x.test"].map((e) => createUser(db, e)),
  );
  abc = await asUser(db, abcAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("ABC Care", "51824753556")])).id);
  sun = await asUser(db, sunAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Sunshine Support", "53004085616")])).id);
  adminRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'administrator'", [abc])).id;
  hrRole = await asUser(db, abcAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_role($1,'HR',null,'coordinator',null) as id", [abc])).id);
  await asUser(db, abcAdmin, (tx) => tx.query("select public.set_role_permissions($1,$2)", [hrRole, ["users.manage", "employees.view"]]));
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'coordinator',$3)", [abc, abcHr, hrRole]);
  mAdmin2 = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'administrator',$3) returning id", [abc, abcAdmin2, adminRole])).id;
  mWorker = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'support_worker') returning id", [abc, abcWorker])).id;
  await db.query("insert into public.employees (organisation_id, user_id, first_name, last_name) values ($1,$2,'Wendy','Worker')", [abc, abcWorker]);
  await db.query("insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','Participant','1990-01-01')", [abc]);
}, 120_000);

describe("membership rows can't be repointed (escalation fix)", () => {
  it("a users.manage holder can't move an Administrator membership to another account", async () => {
    await expect(asUser(db, abcHr, (tx) => tx.query("update public.organisation_memberships set user_id = $1 where id = $2", [alt, mAdmin2]))).rejects.toThrow(/permission denied|cannot be changed/);
    const r = await one<{ user_id: string }>(db, "select user_id from public.organisation_memberships where id = $1", [mAdmin2]);
    expect(r.user_id).toBe(abcAdmin2);
  });

  it("not even an administrator can move a membership to another person or organisation", async () => {
    await expect(asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set user_id = $1 where id = $2", [alt, mWorker]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set organisation_id = $1 where id = $2", [sun, mWorker]))).rejects.toThrow(/permission denied/);
    // Even code running with full rights hits the trigger.
    await expect(db.query("update public.organisation_memberships set user_id = $1 where id = $2", [alt, mWorker])).rejects.toThrow(/cannot be changed/);
  });

  it("the role rules still hold: HR can't make someone Administrator", async () => {
    await expect(asUser(db, abcHr, (tx) => tx.query("update public.organisation_memberships set role_id = $1 where id = $2", [adminRole, mWorker]))).rejects.toThrow(/role whose permissions you hold/);
    await expect(asUser(db, abcHr, (tx) => tx.query("select public.assign_member_role($1, $2)", [mWorker, adminRole]))).rejects.toThrow(/role whose permissions you hold/);
  });

  it("status changes the app makes still work", async () => {
    await asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set status = 'suspended' where id = $1", [mWorker]));
    await asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set status = 'active' where id = $1", [mWorker]));
  });

  it("organisation members can't set or clear the platform's suspension status", async () => {
    await expect(asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set status = 'org_suspended' where id = $1", [mWorker]))).rejects.toThrow(/Only the CareRoster platform/);
  });
});

describe("platform roles", () => {
  it("can only be bootstrapped by the operator, once", async () => {
    await expect(asUserMfa(db, abcAdmin, (tx) => tx.query("select private.bootstrap_platform_superadmin('admin@abc.test')"))).rejects.toThrow(/permission denied/);
    await db.query("select private.bootstrap_platform_superadmin('OPS@careroster.test')");
    await expect(db.query("select private.bootstrap_platform_superadmin('stranger@x.test')")).rejects.toThrow(/already exists/);
  });

  it("aren't reachable through the API or organisation roles", async () => {
    for (const u of [abcAdmin, platform]) {
      await expect(asUserMfa(db, u, (tx) => tx.query("select * from private.platform_admins"))).rejects.toThrow(/permission denied/);
      await expect(asUserMfa(db, u, (tx) => tx.query("insert into private.platform_admins (user_id, role, grant_reason) values ($1,'platform_superadmin','sneaky route')", [u]))).rejects.toThrow(/permission denied/);
    }
    // An organisation administrator with MFA is still not a platform admin.
    await expect(asUserMfa(db, abcAdmin, (tx) => tx.query("select public.platform_overview()"))).rejects.toThrow(/Not authorised/);
    expect(await asUserMfa(db, abcAdmin, (tx) => one<{ w: unknown }>(tx, "select public.platform_whoami() as w"))).toEqual({ w: null });
  });

  it("need an MFA-verified session for every platform function", async () => {
    await expect(asUser(db, platform, (tx) => tx.query("select public.platform_overview()"))).rejects.toThrow(/MFA_REQUIRED/);
    await expect(asUserMfa(db, platform, (tx) => tx.query("select public.platform_overview()"), "aal1")).rejects.toThrow(/MFA_REQUIRED/);
    const who = await asUser(db, platform, (tx) => one<{ w: { role: string; mfa_verified: boolean } }>(tx, "select public.platform_whoami() as w"));
    expect(who.w).toMatchObject({ role: "platform_superadmin", mfa_verified: false });
    const ov = await asUserMfa(db, platform, (tx) => one<{ o: Record<string, unknown> }>(tx, "select public.platform_overview() as o"));
    expect(ov.o).toMatchObject({ organisations: 2, suspended: 0, employees: 1, participants: 1, platform_admins: 1 });
  });

  it("superadmins grant and revoke roles with a reason; others can't", async () => {
    await asUserMfa(db, platform, (tx) => tx.query("select public.platform_grant_role('support@careroster.test','platform_support_admin','Helpdesk cover for December')"));
    await asUserMfa(db, platform, (tx) => tx.query("select public.platform_grant_role('viewer@careroster.test','platform_readonly_admin','Monthly reporting access')"));
    await expect(asUserMfa(db, platform, (tx) => tx.query("select public.platform_grant_role('stranger@x.test','platform_superadmin','x')"))).rejects.toThrow(/reason/);
    await expect(asUserMfa(db, platform, (tx) => tx.query("select public.platform_grant_role('nobody@x.test','platform_superadmin','Covering for leave period')"))).rejects.toThrow(/sign up first/);
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_grant_role('stranger@x.test','platform_superadmin','I would like more access')"))).rejects.toThrow(/Not authorised/);
    await expect(asUserMfa(db, platform, (tx) => tx.query("select public.platform_revoke_role($1,'Trying to remove myself')", [platform]))).rejects.toThrow(/your own/);
    const list = await asUserMfa(db, support, (tx) => rows<{ email: string; role: string }>(tx, "select email, role from public.platform_admins_list()"));
    expect(list.map((x) => x.email).sort()).toEqual(["ops@careroster.test", "support@careroster.test", "viewer@careroster.test"]);
    await expect(asUserMfa(db, readonly, (tx) => tx.query("select * from public.platform_admins_list()"))).rejects.toThrow(/Not authorised/);
  });

  it("the last superadmin can't be removed", async () => {
    await asUserMfa(db, platform, (tx) => tx.query("select public.platform_grant_role('stranger@x.test','platform_superadmin','Second superadmin for cover')"));
    await asUserMfa(db, stranger, (tx) => tx.query("select public.platform_revoke_role($1,'Rotating access for testing')", [platform]));
    await expect(asUserMfa(db, stranger, (tx) => tx.query("select public.platform_revoke_role($1,'Leaving nobody in charge')", [stranger]))).rejects.toThrow(/your own/);
    await db.query("select private.bootstrap_platform_superadmin('ops@careroster.test')").catch(() => undefined); // refused: one exists
    await asUserMfa(db, stranger, (tx) => tx.query("select public.platform_grant_role('ops@careroster.test','platform_superadmin','Restoring the operations lead')"));
    await asUserMfa(db, platform, (tx) => tx.query("select public.platform_revoke_role($1,'Test cover period ended')", [stranger]));
    const supers = await one<{ n: number }>(db, "select count(*)::int n from private.platform_admins where role = 'platform_superadmin' and revoked_at is null");
    expect(supers.n).toBe(1);
  });
});

describe("platform views are aggregate only", () => {
  it("list organisations with counts and no personal names", async () => {
    const list = await asUserMfa(db, readonly, (tx) => rows<Record<string, unknown>>(tx, "select * from public.platform_organisations()"));
    expect(list.map((o) => o.name)).toEqual(["ABC Care", "Sunshine Support"]);
    expect({ employees: Number(list[0].employees), participants: Number(list[0].participants), status: list[0].status }).toEqual({ employees: 1, participants: 1, status: "active" });
    const filtered = await asUserMfa(db, readonly, (tx) => rows<{ name: string }>(tx, "select name from public.platform_organisations('sun')"));
    expect(filtered.map((o) => o.name)).toEqual(["Sunshine Support"]);
    const detail = await asUserMfa(db, readonly, (tx) => one<{ d: Record<string, unknown> }>(tx, "select public.platform_organisation($1) as d", [abc]));
    const text = JSON.stringify(detail.d);
    for (const name of ["Wendy", "Worker", "Pat", "Participant"]) expect(text).not.toContain(name);
  });

  it("organisation admins can't call them", async () => {
    await expect(asUserMfa(db, sunAdmin, (tx) => tx.query("select * from public.platform_organisations()"))).rejects.toThrow(/Not authorised/);
    await expect(asAnon(db, (tx) => tx.query("select * from public.platform_organisations()"))).rejects.toThrow(/permission denied/);
  });
});

describe("suspension", () => {
  it("only superadmins suspend, always with a reason", async () => {
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_set_organisation_status($1,'suspended','Unpaid invoices for 90 days')", [abc]))).rejects.toThrow(/Not authorised/);
    await expect(asUserMfa(db, platform, (tx) => tx.query("select public.platform_set_organisation_status($1,'suspended','short')", [abc]))).rejects.toThrow(/reason/);
  });

  it("blocks every member, keeps the data, and leaves other organisations alone", async () => {
    // One member was already suspended by the organisation itself.
    await asUser(db, abcAdmin, (tx) => tx.query("update public.organisation_memberships set status = 'suspended' where id = $1", [mWorker]));
    const r = await asUserMfa(db, platform, (tx) => one<{ r: { memberships: number } }>(tx, "select public.platform_set_organisation_status($1,'suspended','Unpaid invoices for 90 days') as r", [abc]));
    expect(r.r.memberships).toBe(3); // admin, admin2, HR (the worker was already suspended)
    for (const u of [abcAdmin, abcHr]) {
      expect(await asUser(db, u, (tx) => rows(tx, "select id from public.employees"))).toHaveLength(0);
      expect(await asUser(db, u, (tx) => rows(tx, "select id from public.participants"))).toHaveLength(0);
      await expect(asUser(db, u, (tx) => tx.query("select public.create_role($1,'Sneaky',null,'coordinator',null)", [abc]))).rejects.toThrow();
    }
    const mine = await asUser(db, abcAdmin, (tx) => rows<{ name: string }>(tx, "select name from public.my_suspended_organisations()"));
    expect(mine.map((m) => m.name)).toEqual(["ABC Care"]);
    // Sunshine is untouched.
    expect(await asUser(db, sunAdmin, (tx) => rows(tx, "select id from public.organisations where id = $1", [sun]))).toHaveLength(1);
    // Data kept.
    const kept = await one<{ e: number; p: number }>(db, "select (select count(*)::int from public.employees where organisation_id = $1) e, (select count(*)::int from public.participants where organisation_id = $1) p", [abc]);
    expect(kept).toEqual({ e: 1, p: 1 });
  });

  it("refuses new members while suspended", async () => {
    await expect(db.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'support_worker')", [abc, alt])).rejects.toThrow(/suspended/);
  });

  it("reactivation restores exactly the paused memberships", async () => {
    await asUserMfa(db, platform, (tx) => tx.query("select public.platform_set_organisation_status($1,'active','Invoices paid in full on 5 Dec')", [abc]));
    const statuses = await rows<{ user_id: string; status: string }>(db, "select user_id, status::text from public.organisation_memberships where organisation_id = $1", [abc]);
    const by = Object.fromEntries(statuses.map((s) => [s.user_id, s.status]));
    expect(by[abcAdmin]).toBe("active");
    expect(by[abcHr]).toBe("active");
    expect(by[abcAdmin2]).toBe("active");
    expect(by[abcWorker]).toBe("suspended"); // the organisation's own decision stands
    expect(await asUser(db, abcAdmin, (tx) => rows(tx, "select id from public.employees"))).toHaveLength(1);
  });

  it("is recorded in the platform log and the organisation's own audit log", async () => {
    const events = await asUserMfa(db, readonly, (tx) => rows<{ action: string; reason: string; actor_email: string }>(tx, "select action, reason, actor_email from public.platform_audit($1)", [abc]));
    expect(events.map((e) => e.action)).toEqual(["organisation_reactivated", "organisation_suspended"]);
    expect(events[1]).toMatchObject({ reason: "Unpaid invoices for 90 days", actor_email: "ops@careroster.test" });
    const orgLog = await asUser(db, abcAdmin, (tx) => rows<{ reason: string }>(tx, "select reason from public.audit_logs where entity_type = 'organisation_memberships' and reason like 'Organisation %by the CareRoster platform%'"));
    expect(orgLog.length).toBeGreaterThanOrEqual(6); // 3 paused + 3 restored
  });
});

describe("platform audit log", () => {
  it("is append-only, even for code with full rights", async () => {
    await expect(db.query("update private.platform_audit_events set reason = 'edited'")).rejects.toThrow(/cannot be changed/);
    await expect(db.query("delete from private.platform_audit_events")).rejects.toThrow(/cannot be changed/);
    await expect(db.query("truncate private.platform_audit_events")).rejects.toThrow(/cannot be changed/);
  });

  it("records role grants with the actor", async () => {
    const e = await asUserMfa(db, readonly, (tx) => rows<{ action: string; actor_email: string | null }>(tx, "select action, actor_email from public.platform_audit() where action like 'platform_role%' order by id"));
    expect(e[0]).toMatchObject({ action: "platform_role_granted", actor_email: "operator" });
    expect(e.filter((x) => x.action === "platform_role_revoked")).toHaveLength(2);
  });
});
