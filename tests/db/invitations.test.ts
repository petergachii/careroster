/**
 * Staff invitations: only admins invite; tokens are single-use, expire,
 * are bound to the invited email, and are never stored in plain text.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let adminA: string, coordA: string, adminB: string, newWorker: string, stranger: string;
let orgA: string, orgB: string, empId: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];

beforeAll(async () => {
  db = await createTestDb();
  adminA = await createUser(db, "admin@a.test");
  coordA = await createUser(db, "coord@a.test");
  adminB = await createUser(db, "admin@b.test");
  newWorker = await createUser(db, "new.worker@a.test");
  stranger = await createUser(db, "stranger@x.test");
  orgA = await asUser(db, adminA, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id,
  );
  orgB = await asUser(db, adminB, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider B", "22222222222")])).id,
  );
  await asUser(db, adminA, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator')", [orgA, coordA]);
    empId = (
      await one<{ id: string }>(
        tx,
        "insert into public.employees (organisation_id, first_name, last_name, email) values ($1,'New','Worker','new.worker@a.test') returning id",
        [orgA],
      )
    ).id;
  });
}, 60_000);

const invite = (as: string, org: string, email: string, role = "support_worker", emp: string | null = null) =>
  asUser(db, as, async (tx) =>
    (await one<{ t: string }>(tx, "select public.create_invitation($1,$2,$3,$4) as t", [org, email, role, emp])).t,
  );

describe("invitations", () => {
  it("only administrators of the organisation can invite", async () => {
    await expect(invite(coordA, orgA, "x@a.test")).rejects.toThrow(/do not have permission/);
    await expect(invite(adminB, orgA, "x@a.test")).rejects.toThrow(/do not have permission/);
  });

  it("stores only a hash of the token, and never audits it", async () => {
    const token = await invite(adminA, orgA, "New.Worker@A.test", "support_worker", empId);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const row = await one<{ token_hash: string; email: string }>(db, "select token_hash, email from public.invitations");
    expect(row.token_hash).not.toBe(token);
    expect(row.email).toBe("new.worker@a.test");
    const audit = await db.query("select changes::text as c from public.audit_logs where entity_type = 'invitations'");
    expect(JSON.stringify(audit.rows)).not.toContain(row.token_hash);
  });

  it("anyone holding the token can preview it; others learn nothing", async () => {
    const token = await invite(adminA, orgA, "preview@a.test", "coordinator");
    const p = await asAnon(db, async (tx) => one<{ j: { organisation_name: string; status: string } }>(tx, "select public.get_invitation($1) as j", [token]));
    expect(p.j).toMatchObject({ organisation_name: "Provider A", status: "open" });
    const bad = await asAnon(db, async (tx) => one<{ j: unknown }>(tx, "select public.get_invitation('nope') as j"));
    expect(bad.j).toBeNull();
    // Invitations table itself is unreadable to coordinators and other tenants.
    expect((await asUser(db, coordA, (tx) => tx.query("select * from public.invitations"))).rows).toHaveLength(0);
    expect((await asUser(db, adminB, (tx) => tx.query("select * from public.invitations"))).rows).toHaveLength(0);
  });

  it("a different signed-in user cannot use someone else's invitation", async () => {
    const token = await invite(adminA, orgA, "new.worker@a.test", "support_worker", empId);
    await expect(asUser(db, stranger, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(
      /different email/,
    );

    // The right person accepts: membership created and employee record linked.
    await asUser(db, newWorker, (tx) => tx.query("select public.accept_invitation($1)", [token]));
    const m = await one<{ role: string }>(db, "select role from public.organisation_memberships where user_id = $1", [newWorker]);
    expect(m.role).toBe("support_worker");
    const e = await one<{ user_id: string }>(db, "select user_id from public.employees where id = $1", [empId]);
    expect(e.user_id).toBe(newWorker);

    // Single use.
    await expect(asUser(db, newWorker, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/already been used/);
  });

  it("re-inviting replaces the old link, and expired or revoked links fail", async () => {
    const first = await invite(adminA, orgA, "later@a.test");
    const second = await invite(adminA, orgA, "later@a.test");
    const later = await createUser(db, "later@a.test");
    await expect(asUser(db, later, (tx) => tx.query("select public.accept_invitation($1)", [first]))).rejects.toThrow(/not valid/);

    await db.query("update public.invitations set expires_at = now() - interval '1 minute' where email = 'later@a.test' and revoked_at is null");
    await expect(asUser(db, later, (tx) => tx.query("select public.accept_invitation($1)", [second]))).rejects.toThrow(/expired/);
  });

  it("refuses to invite someone who is already an active member", async () => {
    await expect(invite(adminA, orgA, "coord@a.test")).rejects.toThrow(/already a member/);
  });

  it("member directory is limited to managers of the same organisation", async () => {
    const rows = await asUser(db, coordA, (tx) => tx.query<{ email: string }>("select * from public.list_members($1)", [orgA]));
    expect(rows.rows.map((r) => r.email)).toContain("admin@a.test");
    expect((await asUser(db, adminB, (tx) => tx.query("select * from public.list_members($1)", [orgA]))).rows).toHaveLength(0);
    expect((await asUser(db, newWorker, (tx) => tx.query("select * from public.list_members($1)", [orgA]))).rows).toHaveLength(0);
  });

  it("other tenants cannot attach their employees to an invitation", async () => {
    await expect(invite(adminB, orgB, "x@b.test", "support_worker", empId)).rejects.toThrow(/Employee not found/);
  });
});
