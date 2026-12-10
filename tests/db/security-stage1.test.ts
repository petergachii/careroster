/**
 * 1.2.5 security fixes (audit 10 Dec 2026): append-only audit evidence (F-13),
 * verified email on every invitation path (F-14), account security events (F-05).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, invited: string, unverified: string, stranger: string;
let org: string, workerRole: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];

async function invite(email: string) {
  const token = await asUser(db, admin, async (tx) =>
    (await one<{ t: string }>(tx, "select public.create_role_invitation($1,$2,$3,null) as t", [org, email, workerRole])).t,
  );
  const id = (await one<{ id: string }>(db, "select id from public.invitations where token_hash = private.hash_token($1)", [token])).id;
  return { token, id };
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@sec.test");
  invited = await createUser(db, "invited@sec.test");
  unverified = await createUser(db, "unverified@sec.test");
  stranger = await createUser(db, "stranger@sec.test");
  await db.query("update auth.users set email_confirmed_at = null where id = $1", [unverified]);
  org = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Secure Care", "33333333333")])).id,
  );
  workerRole = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [org])).id;
}, 60_000);

describe("audit evidence is append-only (F-13)", () => {
  it("has audit rows to protect", async () => {
    const n = Number((await one<{ n: string }>(db, "select count(*) n from public.audit_logs where organisation_id = $1", [org])).n);
    expect(n).toBeGreaterThan(0);
  });

  it.each([
    ["update public.audit_logs set reason = 'edited'"],
    ["delete from public.audit_logs"],
    ["truncate public.audit_logs"],
  ])("refuses %s even for the table owner", async (sql) => {
    await expect(db.query(sql)).rejects.toThrow(/cannot be changed or deleted/);
  });

  it("refuses changes to security events, and still accepts new ones", async () => {
    await db.query("insert into private.security_events (kind, key_prefix) values ('test', 'abc')");
    await expect(db.query("update private.security_events set kind = 'x'")).rejects.toThrow(/cannot be changed/);
    await expect(db.query("delete from private.security_events")).rejects.toThrow(/cannot be changed/);
    await expect(db.query("truncate private.security_events")).rejects.toThrow(/cannot be changed/);
  });

  it("signed-in users can't write audit rows at all", async () => {
    await expect(
      asUser(db, admin, (tx) => tx.query("update public.audit_logs set reason = 'x' where organisation_id = $1", [org])),
    ).rejects.toThrow();
    await expect(asUser(db, admin, (tx) => tx.query("delete from public.audit_logs where organisation_id = $1", [org]))).rejects.toThrow();
  });

  it("platform audit events stay protected", async () => {
    await expect(db.query("truncate private.platform_audit_events")).rejects.toThrow(/cannot be changed/);
  });
});

describe("invitations need a verified, matching email on every path (F-14)", () => {
  it("refuses an unverified account holding the token link", async () => {
    const { token } = await invite("unverified@sec.test");
    await expect(asUser(db, unverified, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(
      /Confirm your email address first/,
    );
    const m = await one<{ n: string }>(db, "select count(*) n from public.organisation_memberships where user_id = $1", [unverified]);
    expect(Number(m.n)).toBe(0);
  });

  it("refuses an unverified account accepting by id", async () => {
    const { id } = await invite("unverified@sec.test");
    await expect(asUser(db, unverified, (tx) => tx.query("select public.accept_invitation_by_id($1)", [id]))).rejects.toThrow();
  });

  it("refuses someone else's token, even if verified", async () => {
    const { token } = await invite("invited@sec.test");
    await expect(asUser(db, stranger, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(
      /different email address/,
    );
  });

  it("accepts the verified invitee once, and refuses a replay", async () => {
    const { token } = await invite("invited@sec.test");
    const joined = await asUser(db, invited, async (tx) => (await one<{ o: string }>(tx, "select public.accept_invitation($1) o", [token])).o);
    expect(joined).toBe(org);
    await expect(asUser(db, invited, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/already been used/);
  });

  it("refuses a revoked invitation", async () => {
    const { token, id } = await invite("stranger@sec.test");
    await asUser(db, admin, (tx) => tx.query("select public.revoke_invitation($1)", [id]));
    await expect(asUser(db, stranger, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/not valid/);
  });

  it("refuses an expired invitation", async () => {
    const { token, id } = await invite("stranger@sec.test");
    await db.query("update public.invitations set expires_at = now() - interval '1 minute' where id = $1", [id]);
    await expect(asUser(db, stranger, (tx) => tx.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/expired/);
  });

  it("the shared completion step can't be called directly", async () => {
    const { id } = await invite("stranger@sec.test");
    await expect(asUser(db, stranger, (tx) => tx.query("select private.complete_invitation($1, $2)", [id, stranger]))).rejects.toThrow();
  });
});

describe("account security events (F-05)", () => {
  const events = async (kind: string) =>
    (await db.query<{ detail: { user_id: string } }>("select detail from private.security_events where kind = $1", [kind])).rows;

  it("records a password change for the signed-in user only, once a minute", async () => {
    await asUser(db, invited, (tx) => tx.query("select public.record_account_security_event('password_changed')"));
    await asUser(db, invited, (tx) => tx.query("select public.record_account_security_event('password_changed')"));
    const rows = await events("password_changed");
    expect(rows).toHaveLength(1);
    expect(rows[0].detail.user_id).toBe(invited);
  });

  it("accepts only known kinds", async () => {
    await expect(asUser(db, invited, (tx) => tx.query("select public.record_account_security_event('rate_limited')"))).rejects.toThrow(
      /Invalid event/,
    );
  });

  it("is not available signed-out, and nobody can read the events through the API", async () => {
    await expect(asAnon(db, (tx) => tx.query("select public.record_account_security_event('password_changed')"))).rejects.toThrow();
    await expect(asUser(db, invited, (tx) => tx.query("select * from private.security_events"))).rejects.toThrow();
  });
});
