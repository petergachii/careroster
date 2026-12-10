/**
 * 1.2.6 passkeys for every account (security remediation Stage 2).
 * The session's proof comes from the JWT claims Supabase signs: aal and amr.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAnon, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let adminA: string, worker: string, adminB: string, both: string, ops: string;
let orgA: string, orgB: string, workerRoleA: string;

const now = () => Math.floor(Date.now() / 1000);
type Proof = "aal1" | "totp" | "passkey" | { passkeyAgeMin: number };

function claims(user: string, proof: Proof) {
  const amr: { method: string; timestamp: number }[] = [{ method: "password", timestamp: now() - 3600 }];
  let aal = "aal1";
  if (proof === "totp") {
    aal = "aal2";
    amr.push({ method: "totp", timestamp: now() - 60 });
  } else if (proof === "passkey" || typeof proof === "object") {
    aal = "aal2";
    const age = typeof proof === "object" ? proof.passkeyAgeMin : 1;
    amr.push({ method: "mfa/webauthn", timestamp: now() - age * 60 });
  }
  return { sub: user, role: "authenticated", aal, amr, session_id: "00000000-0000-0000-0000-000000000001" };
}

/** Run as a signed-in user whose session proves `proof`, optionally as a Data API request. */
async function as<T>(user: string, proof: Proof, fn: (tx: Db) => Promise<T>, request?: { path: string; method?: string }) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims(user, proof))]);
    if (request) {
      await tx.query("select set_config('request.path', $1, true), set_config('request.method', $2, true)", [
        request.path,
        request.method ?? "GET",
      ]);
    }
    await tx.exec("set local role authenticated");
    return fn(tx as unknown as Db);
  });
}
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const check = (user: string, proof: Proof, path: string, method = "GET") =>
  as(user, proof, (tx) => tx.query("select public.pre_request_check()"), { path, method });
const perm = (user: string, proof: Proof, org: string, key: string) =>
  as(user, proof, async (tx) => (await one<{ ok: boolean }>(tx, "select private.has_permission($1, $2) ok", [org, key])).ok);
const addPasskey = (user: string, createdMinutesAgo = 60) =>
  db.query(
    "insert into auth.mfa_factors (user_id, friendly_name, factor_type, status, created_at) values ($1, 'Phone', 'webauthn', 'verified', now() - make_interval(mins => $2))",
    [user, createdMinutesAgo],
  );
const setDates = (org: string, everyone: string | null, privileged: string | null) =>
  db.query(
    `insert into public.organisation_security (organisation_id, passkey_everyone_from, passkey_privileged_from) values ($1, $2::timestamptz, $3::timestamptz)
     on conflict (organisation_id) do update set passkey_everyone_from = excluded.passkey_everyone_from, passkey_privileged_from = excluded.passkey_privileged_from`,
    [org, everyone, privileged],
  );
const PAST = "2026-01-01T00:00:00Z";

beforeAll(async () => {
  db = await createTestDb();
  adminA = await createUser(db, "admin@a.test");
  worker = await createUser(db, "worker@a.test");
  adminB = await createUser(db, "admin@b.test");
  both = await createUser(db, "both@ab.test");
  ops = await createUser(db, "ops@careroster.test");
  orgA = await as(adminA, "aal1", async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider A", "11111111111")])).id);
  orgB = await as(adminB, "aal1", async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider B", "22222222222")])).id);
  workerRoleA = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [orgA])).id;
  const workerRoleB = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = 'support_worker'", [orgB])).id;
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3)", [orgA, worker, workerRoleA]);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3)", [orgA, both, workerRoleA]);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3)", [orgB, both, workerRoleB]);
  await db.query("select private.bootstrap_platform_superadmin('ops@careroster.test')");
}, 120_000);

describe("what the session proves", () => {
  const at = (user: string, proof: Proof) => as(user, proof, async (tx) => (await one<{ t: string | null }>(tx, "select private.session_passkey_at() t")).t);
  it("only an aal2 session with mfa/webauthn counts as a passkey session", async () => {
    expect(await at(worker, "aal1")).toBeNull();
    expect(await at(worker, "totp")).toBeNull();
    expect(await at(worker, "passkey")).not.toBeNull();
  });

  it("ignores a passkey method claimed on an aal1 session, and malformed claims", async () => {
    const odd = await db.transaction(async (tx) => {
      const out: (string | null)[] = [];
      for (const c of [
        { sub: worker, role: "authenticated", aal: "aal1", amr: [{ method: "mfa/webauthn", timestamp: now() }] },
        { sub: worker, role: "authenticated", aal: "aal2", amr: "mfa/webauthn" },
        { sub: worker, role: "authenticated", aal: "aal2", amr: [{ method: "mfa/webauthn", timestamp: "soon" }] },
        { sub: worker, role: "authenticated", aal: "aal2", amr: ["mfa/webauthn"] },
      ]) {
        await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(c)]);
        out.push((await one<{ t: string | null }>(tx as unknown as Db, "select private.session_passkey_at() t")).t);
      }
      return out;
    });
    expect(odd).toEqual([null, null, null, null]);
  });
});

describe("before any deadline nothing changes", () => {
  it("lets password-only sessions use the API and privileged permissions", async () => {
    await expect(check(worker, "aal1", "/employees")).resolves.toBeDefined();
    expect(await perm(adminA, "aal1", orgA, "users.manage")).toBe(true);
    await expect(check(adminA, "aal1", "/rpc/assign_member_role", "POST")).resolves.toBeDefined();
  });

  it("signed-out requests are never affected", async () => {
    await expect(asAnon(db, (tx) => tx.query("select public.pre_request_check()"))).resolves.toBeDefined();
  });
});

describe("setting the dates", () => {
  const set = (user: string, proof: Proof, everyone: string | null, privileged: string | null, org = orgA) =>
    as(user, proof, (tx) => tx.query("select public.set_passkey_policy($1, $2::timestamptz, $3::timestamptz)", [org, everyone, privileged]));
  const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

  it("needs users.manage in that organisation", async () => {
    await expect(set(worker, "aal1", inDays(7), null)).rejects.toThrow(/Not authorised/);
    await expect(set(adminB, "aal1", inDays(7), null)).rejects.toThrow(/Not authorised/);
  });

  it("allows 24 hours to 30 days of notice, administrators no later than everyone", async () => {
    await expect(set(adminA, "aal1", inDays(0.5), null)).rejects.toThrow(/24 hours and 30 days/);
    await expect(set(adminA, "aal1", inDays(31), null)).rejects.toThrow(/24 hours and 30 days/);
    await expect(set(adminA, "aal1", inDays(5), inDays(7))).rejects.toThrow(/later date/);
  });

  it("records the change, and tells every member", async () => {
    await set(adminA, "aal1", inDays(14), inDays(7));
    const audit = await one<{ n: string }>(db, "select count(*) n from public.audit_logs where organisation_id = $1 and action = 'passkey_policy_changed'", [orgA]);
    expect(Number(audit.n)).toBe(1);
    const told = await db.query<{ recipient_user_id: string }>(
      "select recipient_user_id from public.notifications where organisation_id = $1 and type = 'security_notice'",
      [orgA],
    );
    expect(told.rows.map((r) => r.recipient_user_id).sort()).toEqual([worker, both].sort()); // not the admin who set it
  });

  it("a date already in force can't be moved later or removed", async () => {
    await setDates(orgA, PAST, PAST);
    await expect(set(adminA, "passkey", inDays(10), null)).rejects.toThrow(/already in force/);
    await setDates(orgA, null, null);
  });
});

describe("after the deadline for everyone", () => {
  beforeAll(() => setDates(orgA, PAST, PAST));

  it("refuses password-only and TOTP sessions on every Data API request", async () => {
    await expect(check(worker, "aal1", "/employees")).rejects.toThrow(/PASSKEY_REQUIRED/);
    await expect(check(worker, "totp", "/rpc/list_members", "POST")).rejects.toThrow(/PASSKEY_REQUIRED/);
  });

  it("still allows what the passkey pages need", async () => {
    for (const path of ["/rpc/my_security_status", "/rpc/my_security_overview", "/rpc/record_account_security_event"]) {
      await expect(check(worker, "aal1", path, "POST")).resolves.toBeDefined();
    }
  });

  it("lets a passkey session through", async () => {
    await expect(check(worker, "passkey", "/employees")).resolves.toBeDefined();
  });

  it("applies to someone in two organisations even if only one has a date (account-wide)", async () => {
    await expect(check(both, "aal1", "/employees")).rejects.toThrow(/PASSKEY_REQUIRED/);
  });

  it("doesn't touch another organisation's people", async () => {
    await expect(check(adminB, "aal1", "/employees")).resolves.toBeDefined();
    expect(await perm(adminB, "aal1", orgB, "users.manage")).toBe(true);
  });

  it("hides notifications from realtime and reads without a passkey", async () => {
    const count = (proof: Proof) => as(worker, proof, async (tx) => Number((await one<{ n: string }>(tx, "select count(*) n from public.notifications")).n));
    expect(await count("passkey")).toBeGreaterThan(0);
    expect(await count("aal1")).toBe(0);
  });

  it("closes employee document storage without a passkey", async () => {
    const path = `${orgA}/scratch/${crypto.randomUUID()}.pdf`;
    await db.query("insert into storage.objects (bucket_id, name, owner_id) values ('employee-documents', $1, $2)", [path, worker]);
    const seen = (proof: Proof) =>
      as(worker, proof, async (tx) => Number((await one<{ n: string }>(tx, "select count(*) n from storage.objects where name = $1", [path])).n));
    expect(await seen("passkey")).toBe(1);
    expect(await seen("aal1")).toBe(0);
  });

  it("reports the requirement to the person", async () => {
    const s = await as(worker, "aal1", async (tx) => (await one<{ s: Record<string, unknown> }>(tx, "select public.my_security_status() s")).s);
    expect(s).toMatchObject({ required_now: true, has_passkey: false, session_aal: "aal1" });
  });

  afterAll(() => setDates(orgA, null, null));
});

describe("privileged permissions after the administrators' date", () => {
  beforeAll(() => setDates(orgA, null, PAST));

  it("count only for a passkey session", async () => {
    expect(await perm(adminA, "aal1", orgA, "users.manage")).toBe(false);
    expect(await perm(adminA, "totp", orgA, "audit.view")).toBe(false);
    expect(await perm(adminA, "passkey", orgA, "users.manage")).toBe(true);
    const orgs = (proof: Proof) => as(adminA, proof, async (tx) => (await tx.query("select private.orgs_with_permission_unscoped('audit.view') o")).rows.length);
    expect(await orgs("aal1")).toBe(0);
    expect(await orgs("passkey")).toBe(1);
  });

  it("leave everyday permissions and other people alone", async () => {
    expect(await perm(adminA, "aal1", orgA, "shifts.view_all")).toBe(true);
    await expect(check(worker, "aal1", "/employees")).resolves.toBeDefined();
  });

  afterAll(() => setDates(orgA, null, null));
});

describe("step-up for high-impact actions", () => {
  it("isn't needed before any date for someone without a passkey", async () => {
    await expect(check(worker, "aal1", "/organisation_memberships", "PATCH")).resolves.toBeDefined();
  });

  it("needs a passkey check in the last 15 minutes once the person has a passkey", async () => {
    await addPasskey(adminA);
    await expect(check(adminA, "aal1", "/rpc/assign_member_role", "POST")).rejects.toThrow(/STEP_UP_REQUIRED/);
    await expect(check(adminA, { passkeyAgeMin: 20 }, "/rpc/assign_member_role", "POST")).rejects.toThrow(/STEP_UP_REQUIRED/);
    await expect(check(adminA, { passkeyAgeMin: 5 }, "/rpc/assign_member_role", "POST")).resolves.toBeDefined();
  });

  it("covers member changes and role permissions, but not reading them", async () => {
    await expect(check(adminA, { passkeyAgeMin: 20 }, "/organisation_memberships", "PATCH")).rejects.toThrow(/STEP_UP_REQUIRED/);
    await expect(check(adminA, { passkeyAgeMin: 20 }, "/role_permissions", "DELETE")).rejects.toThrow(/STEP_UP_REQUIRED/);
    await expect(check(adminA, { passkeyAgeMin: 20 }, "/organisation_memberships", "GET")).resolves.toBeDefined();
  });

  it("applies once a date has passed, even without a passkey yet", async () => {
    await setDates(orgB, null, PAST);
    await expect(check(adminB, "aal1", "/rpc/create_role_invitation", "POST")).rejects.toThrow(/STEP_UP_REQUIRED/);
    await setDates(orgB, null, null);
  });
});

describe("recovery", () => {
  const recover = (by: string, proof: Proof, org: string, user: string, reason = "Phone lost on 10 Dec, identity confirmed in person", totp = false) =>
    as(by, proof, async (tx) => (await one<{ r: { factors_removed: number; sessions_ended: number } }>(tx, "select public.start_passkey_recovery($1,$2,$3,$4) r", [org, user, reason, totp])).r);

  beforeAll(async () => {
    await addPasskey(worker);
    await db.query("insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified')", [worker]);
    const s = await one<{ id: string }>(db, "insert into auth.sessions (user_id) values ($1) returning id", [worker]);
    await db.query("insert into auth.refresh_tokens (user_id, session_id) values ($1, $2)", [worker, s.id]);
  });

  it("is refused to people without users.manage, other organisations, short reasons and yourself", async () => {
    await expect(recover(worker, "passkey", orgA, adminA)).rejects.toThrow(/Not authorised/);
    await expect(recover(adminB, "passkey", orgB, worker)).rejects.toThrow(/Member not found/);
    await expect(recover(adminB, "passkey", orgA, worker)).rejects.toThrow(/Not authorised/);
    await expect(recover(adminA, "passkey", orgA, worker, "lost")).rejects.toThrow(/at least 10/);
    await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'support_worker',$3)", [orgA, ops, workerRoleA]);
    await expect(recover(adminA, "passkey", orgA, ops)).rejects.toThrow(/platform/);
  });

  it("removes the passkeys, ends every session, keeps the authenticator app unless asked, and records it", async () => {
    const r = await recover(adminA, "passkey", orgA, worker);
    expect(r).toEqual({ factors_removed: 1, sessions_ended: 1 });
    const left = await db.query<{ factor_type: string }>("select factor_type from auth.mfa_factors where user_id = $1", [worker]);
    expect(left.rows.map((x) => x.factor_type)).toEqual(["totp"]);
    expect(Number((await one<{ n: string }>(db, "select count(*) n from auth.refresh_tokens where user_id = $1", [worker])).n)).toBe(0);
    expect(Number((await one<{ n: string }>(db, "select count(*) n from public.audit_logs where action = 'passkey_recovery' and entity_id = $1", [worker])).n)).toBe(1);
    expect(Number((await one<{ n: string }>(db, "select count(*) n from public.notifications where recipient_user_id = $1 and title = 'Your passkeys were reset'", [worker])).n)).toBe(1);
  });

  it("shows the person an open recovery until a new passkey is added", async () => {
    const status = async () =>
      (await as(worker, "aal1", async (tx) => (await one<{ o: { recoveries: { status: string }[] } }>(tx, "select public.my_security_overview() o", [])).o)).recoveries[0].status;
    expect(await status()).toBe("open");
    await addPasskey(worker, -1); // added after the recovery
    expect(await status()).toBe("completed");
  });
});

describe("a person's own security information", () => {
  it("shows only their own factors and sessions", async () => {
    const o = await as(adminA, "passkey", async (tx) => (await one<{ o: { factors: unknown[]; sessions: unknown[] } }>(tx, "select public.my_security_overview() o")).o);
    expect(o.factors).toHaveLength(1);
    expect(o.sessions).toHaveLength(0);
  });

  it("coverage is for users.manage holders in that organisation only", async () => {
    const rows = (by: string, org: string) => as(by, "passkey", async (tx) => (await tx.query("select * from public.org_passkey_coverage($1)", [org])).rows.length);
    expect(await rows(adminA, orgA)).toBeGreaterThan(0);
    expect(await rows(worker, orgA)).toBe(0);
    expect(await rows(adminB, orgA)).toBe(0);
  });

  it("security tables stay closed to the API", async () => {
    await expect(as(worker, "passkey", (tx) => tx.query("select * from private.passkey_recoveries"))).rejects.toThrow();
    await expect(as(worker, "passkey", (tx) => tx.query("insert into public.organisation_security (organisation_id) values ($1)", [orgB]))).rejects.toThrow();
    await expect(as(worker, "passkey", (tx) => tx.query("select private.do_passkey_recovery($1,$2,'xxxxxxxxxxxx',false)", [orgA, adminA]))).rejects.toThrow();
  });
});

describe("platform staff", () => {
  const isAdmin = (proof: Proof) =>
    as(ops, proof, async (tx) => (await one<{ ok: boolean }>(tx, "select private.is_platform_admin('platform_readonly_admin') ok")).ok);

  it("keep TOTP access until the platform date, then need a passkey", async () => {
    expect(await isAdmin("totp")).toBe(true);
    await db.query("update private.platform_security set passkey_from = $1::timestamptz", [PAST]);
    expect(await isAdmin("totp")).toBe(false);
    expect(await isAdmin("passkey")).toBe(true);
    await expect(as(ops, "totp", (tx) => tx.query("select public.platform_security_settings()"))).resolves.toBeDefined();
    await expect(check(ops, "totp", "/rpc/platform_overview", "POST")).rejects.toThrow(/PASSKEY_REQUIRED/);
    const who = (proof: Proof) => as(ops, proof, async (tx) => (await one<{ w: Record<string, unknown> }>(tx, "select public.platform_whoami() w")).w);
    expect(await who("totp")).toMatchObject({ mfa_verified: true, passkey_ok: false });
    expect(await who("passkey")).toMatchObject({ mfa_verified: true, passkey_ok: true });
    await db.query("update private.platform_security set passkey_from = null");
    expect(await who("totp")).toMatchObject({ passkey_ok: true });
  });

  it("superadmins set the platform date and confirmation window within limits, and it's logged", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await as(ops, "totp", (tx) => tx.query("select public.platform_set_passkey_policy($1::timestamptz, 20)", [soon]));
    const s = await as(ops, "totp", async (tx) => (await one<{ s: { step_up_minutes: number; passkey_from: string } }>(tx, "select public.platform_security_settings() s")).s);
    expect(s.step_up_minutes).toBe(20);
    await expect(as(ops, "totp", (tx) => tx.query("select public.platform_set_passkey_policy(null, 2)"))).rejects.toThrow(/5 to 60 minutes/);
    await expect(as(ops, "totp", (tx) => tx.query("select public.platform_set_passkey_policy(now() + interval '2 hours', 15)"))).rejects.toThrow(/24 hours and 30 days/);
    await expect(as(adminA, "totp", (tx) => tx.query("select public.platform_set_passkey_policy(null, 15)"))).rejects.toThrow();
    const log = await one<{ n: number }>(db, "select count(*)::int n from private.platform_audit_events where action = 'passkey_policy_changed'");
    expect(log.n).toBeGreaterThan(0);
    await db.query("update private.platform_security set passkey_from = null, step_up_minutes = 15");
  });

  it("superadmins can reset a passkey by email when no organisation administrator can", async () => {
    await addPasskey(adminB);
    await expect(as(ops, "totp", (tx) => tx.query("select public.platform_start_passkey_recovery('nobody@x.test', 'Lost phone, verified by call', false)"))).rejects.toThrow(
      /No account uses that email/,
    );
    await expect(as(ops, "totp", (tx) => tx.query("select public.platform_start_passkey_recovery('ADMIN@b.test', 'short', false)"))).rejects.toThrow(/at least 10/);
    const r = await as(ops, "totp", async (tx) => (await one<{ r: { factors_removed: number } }>(tx, "select public.platform_start_passkey_recovery(' ADMIN@b.test ', 'Lost phone, verified by call', false) r")).r);
    expect(r.factors_removed).toBe(1);
    const log = await one<{ n: number }>(db, "select count(*)::int n from private.platform_audit_events where action = 'passkey_recovery'");
    expect(log.n).toBe(1);
    await expect(as(adminA, "passkey", (tx) => tx.query("select public.platform_start_passkey_recovery('admin@b.test', 'Lost phone, verified by call', false)"))).rejects.toThrow();
  });
});
