/**
 * Just-in-time platform support access (1.2.1, Release B).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, asUserMfa, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let orgAdmin: string, worker: string, otherAdmin: string, superA: string, superB: string, support: string, readonly: string;
let org: string, other: string, workerMembership: string, adminRole: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const start = (who: string, scope: string, o = org, minutes = 60) =>
  asUserMfa(db, who, async (tx) => (await one<{ id: string }>(tx, "select public.platform_support_start($1,$2,'Customer reported roster not loading',$3) as id", [o, scope, minutes])).id);
const view = (who: string, session: string, section: string, aal = "aal2") =>
  asUserMfa(db, who, async (tx) => (await one<{ v: unknown }>(tx, "select public.platform_support_view($1,$2) as v", [session, section])).v, aal);

beforeAll(async () => {
  db = await createTestDb();
  [orgAdmin, worker, otherAdmin, superA, superB, support, readonly] = await Promise.all(
    ["admin@abc.test", "worker@abc.test", "admin@sun.test", "a@careroster.test", "b@careroster.test", "help@careroster.test", "view@careroster.test"].map((e) => createUser(db, e)),
  );
  org = await asUser(db, orgAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("ABC Care", "51824753556")])).id);
  other = await asUser(db, otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Sunshine Support", "53004085616")])).id);
  workerMembership = (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'support_worker') returning id", [org, worker])).id;
  adminRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'administrator'", [org])).id;
  await db.query("insert into public.employees (organisation_id, user_id, first_name, last_name, phone, email) values ($1,$2,'Wendy','Worker','0400111222','wendy@private.test')", [org, worker]);
  await db.query("insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','Secret','1990-01-01')", [org]);
  await db.query("select private.bootstrap_platform_superadmin('a@careroster.test')");
  await asUserMfa(db, superA, async (tx) => {
    await tx.query("select public.platform_grant_role('b@careroster.test','platform_superadmin','Second superadmin for approvals')");
    await tx.query("select public.platform_grant_role('help@careroster.test','platform_support_admin','Helpdesk team member')");
    await tx.query("select public.platform_grant_role('view@careroster.test','platform_readonly_admin','Reporting access only')");
  });
}, 120_000);

describe("starting support sessions", () => {
  it("needs a support role, MFA, a reason and a sensible length", async () => {
    await expect(start(readonly, "read")).rejects.toThrow(/Not authorised/);
    await expect(start(orgAdmin, "read")).rejects.toThrow(/Not authorised/);
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_support_start($1,'read','x',60)", [org]))).rejects.toThrow(/15 characters/);
    await expect(start(support, "read", org, 600)).rejects.toThrow(/4 hours/);
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_support_start($1,'read','Customer reported roster not loading',60)", [org]), "aal1")).rejects.toThrow(/MFA_REQUIRED/);
  });

  it("tells the organisation's administrators, and only them", async () => {
    const s = await start(support, "read");
    const n = await asUser(db, orgAdmin, (tx) => one<{ n: number; t: string }>(tx, "select count(*)::int n, max(title) t from public.notifications where type = 'platform_support'"));
    expect(n).toEqual({ n: 1, t: "CareRoster support opened read-only access" });
    expect((await asUser(db, worker, (tx) => one<{ n: number }>(tx, "select count(*)::int n from public.notifications where type = 'platform_support'"))).n).toBe(0);
    await expect(start(support, "read")).rejects.toThrow(/already have an open/);
    await asUserMfa(db, support, (tx) => tx.query("select public.platform_support_end($1,'Issue resolved quickly')", [s]));
  });
});

describe("what a read-only session can see", () => {
  let s: string;
  beforeAll(async () => {
    s = await start(support, "read");
  });

  it("shows members, roles and employees without contact details or participant names", async () => {
    const members = (await view(support, s, "members")) as { email: string }[];
    expect(members.map((m) => m.email).sort()).toEqual(["admin@abc.test", "worker@abc.test"]);
    const employees = JSON.stringify(await view(support, s, "employees"));
    expect(employees).toContain("Wendy Worker");
    expect(employees).not.toContain("0400111222");
    expect(employees).not.toContain("wendy@private.test");
    for (const section of ["overview", "roles", "locations", "shifts", "documents", "audit", "members", "employees"]) {
      expect(JSON.stringify(await view(support, s, section))).not.toContain("Secret");
    }
  });

  it("is tied to the person who opened it and the session's organisation", async () => {
    await expect(view(superB, s, "members")).rejects.toThrow(/SUPPORT_SESSION_INACTIVE/);
    await expect(view(support, s, "members", "aal1")).rejects.toThrow(/MFA_REQUIRED/);
    await expect(view(support, s, "participants_sensitive")).rejects.toThrow(/Unknown section/);
  });

  it("can't change anything", async () => {
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_support_assign_role($1,$2,$3,'Make the worker an admin')", [s, workerMembership, adminRole]))).rejects.toThrow(/read-only/);
  });

  it("logs every view, and the organisation sees each one", async () => {
    const sessions = await asUser(db, orgAdmin, async (tx) => (await tx.query<{ status: string; scope: string; activity: { action: string; section: string }[] }>("select status, scope, activity from public.organisation_support_sessions($1)", [org])).rows);
    const active = sessions.find((x) => x.status === "active")!;
    expect(active.scope).toBe("read");
    expect(active.activity.filter((a) => a.action === "support_view").length).toBeGreaterThanOrEqual(9);
    expect(active.activity.map((a) => a.section)).toContain("employees");
    // Another organisation can't see them; a worker can't either.
    await expect(asUser(db, otherAdmin, (tx) => tx.query("select * from public.organisation_support_sessions($1)", [org]))).rejects.toThrow(/permission/);
    await expect(asUser(db, worker, (tx) => tx.query("select * from public.organisation_support_sessions($1)", [org]))).rejects.toThrow(/permission/);
  });

  it("the organisation can end it immediately, and it stops working", async () => {
    await asUser(db, orgAdmin, (tx) => tx.query("select public.organisation_end_support_session($1,'We did not request support')", [s]));
    await expect(view(support, s, "members")).rejects.toThrow(/SUPPORT_SESSION_INACTIVE/);
    await expect(asUser(db, otherAdmin, (tx) => tx.query("select public.organisation_end_support_session($1,'Not ours')", [s]))).rejects.toThrow(/not found/);
  });
});

describe("expiry", () => {
  it("expires on its own", async () => {
    const s = await start(support, "read", org, 15);
    await db.query("update private.platform_support_sessions set starts_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = $1", [s]);
    await expect(view(support, s, "members")).rejects.toThrow(/SUPPORT_SESSION_INACTIVE/);
    const st = await asUserMfa(db, support, (tx) => one<{ status: string }>(tx, "select status from public.platform_support_sessions($1) where id = $2", [org, s]));
    expect(st.status).toBe("expired");
  });
});

describe("write access", () => {
  let w: string;
  it("waits for a second superadmin; the requester can't approve their own", async () => {
    w = await start(superA, "write");
    await expect(view(superA, w, "members")).rejects.toThrow(/SUPPORT_SESSION_INACTIVE/);
    await expect(asUserMfa(db, superA, (tx) => tx.query("select public.platform_support_approve($1)", [w]))).rejects.toThrow(/Another superadmin/);
    await expect(asUserMfa(db, support, (tx) => tx.query("select public.platform_support_approve($1)", [w]))).rejects.toThrow(/Not authorised/);
    await asUserMfa(db, superB, (tx) => tx.query("select public.platform_support_approve($1)", [w]));
    const n = await asUser(db, orgAdmin, (tx) => one<{ n: number }>(tx, "select count(*)::int n from public.notifications where title = 'CareRoster support was approved to make changes'"));
    expect(n.n).toBe(1);
  });

  it("can fix a member's role, which is audited in both logs and announced", async () => {
    await asUserMfa(db, superA, (tx) => tx.query("select public.platform_support_assign_role($1,$2,$3,'Previous administrator left the company')", [w, workerMembership, adminRole]));
    expect((await one<{ role: string }>(db, "select role::text from public.organisation_memberships where id = $1", [workerMembership])).role).toBe("administrator");
    const orgLog = await asUser(db, orgAdmin, (tx) => one<{ reason: string }>(tx, "select reason from public.audit_logs where entity_type = 'organisation_memberships' and reason like 'CareRoster support:%'"));
    expect(orgLog.reason).toBe("CareRoster support: Previous administrator left the company");
    const sessions = await asUser(db, orgAdmin, async (tx) => (await tx.query<{ activity: { action: string }[] }>("select activity from public.organisation_support_sessions($1)", [org])).rows);
    expect(sessions.flatMap((x) => x.activity.map((a) => a.action))).toContain("support_role_changed");
  });

  it("can't reach another organisation's members", async () => {
    const otherMember = (await one<{ id: string }>(db, "select id from public.organisation_memberships where organisation_id = $1", [other])).id;
    await expect(asUserMfa(db, superA, (tx) => tx.query("select public.platform_support_assign_role($1,$2,$3,'Trying another organisation')", [w, otherMember, adminRole]))).rejects.toThrow(/Member not found/);
  });

  it("any superadmin can end it", async () => {
    await asUserMfa(db, superB, (tx) => tx.query("select public.platform_support_end($1,'Work complete')", [w]));
    await expect(view(superA, w, "members")).rejects.toThrow(/SUPPORT_SESSION_INACTIVE/);
  });
});

describe("sessions table", () => {
  it("isn't reachable through the API", async () => {
    await expect(asUserMfa(db, superA, (tx) => tx.query("select * from private.platform_support_sessions"))).rejects.toThrow(/permission denied/);
    await expect(asUserMfa(db, superA, (tx) => tx.query("select private.support_session($1)", ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]))).rejects.toThrow(/permission denied/);
  });
});
