/**
 * 1.2.8 removing an employee: access revoked at once; no history → deleted;
 * history → kept read-only as "removed" and anonymised after 7 years.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, scopedAdmin: string, worker: string, newbie: string, twoOrgs: string, otherAdmin: string;
let org: string, otherOrg: string, house: string;
let empWorker: string, empNewbie: string, empTwoOrgs: string, empAdmin: string, empPaper: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const now = () => Math.floor(Date.now() / 1000);

type Proof = "password" | "passkey" | { passkeyAgeMin: number };
async function as<T>(user: string, fn: (tx: Db) => Promise<T>, proof: Proof = "password") {
  const amr: { method: string; timestamp: number }[] = [{ method: "password", timestamp: now() - 3600 }];
  let aal = "aal1";
  if (proof !== "password") {
    aal = "aal2";
    amr.push({ method: "mfa/webauthn", timestamp: now() - (typeof proof === "object" ? proof.passkeyAgeMin : 1) * 60 });
  }
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", aal, amr })]);
    await tx.exec("set local role authenticated");
    return fn(tx as unknown as Db);
  });
}
const remove = (by: string, emp: string, reason: string, name: string, proof: Proof = "password") =>
  as(by, async (tx) => (await one<{ r: Record<string, unknown> }>(tx, "select public.remove_employee($1,$2,$3) r", [emp, reason, name])).r, proof);
const preview = (by: string, emp: string) =>
  as(by, async (tx) => (await one<{ r: Record<string, unknown> }>(tx, "select public.employee_removal_preview($1) r", [emp])).r);
const count = async (sql: string, p: unknown[] = []) => (await one<{ n: number }>(db, `select count(*)::int n from (${sql}) x`, p)).n;
const REASON = "Left the organisation on 10 Dec";

async function member(o: string, user: string, systemKey: string, role: string) {
  const roleId = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [o, systemKey])).id;
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4)", [o, user, role, roleId]);
}
async function employee(o: string, user: string | null, first: string, last: string, email: string | null = null) {
  return (
    await one<{ id: string }>(
      db,
      "insert into public.employees (organisation_id, user_id, first_name, last_name, email, phone, address_line1, ndis_screening_status, ndis_screening_number) values ($1,$2,$3,$4,$5,'0400 000 000','1 Main St','cleared','WS-123') returning id",
      [o, user, first, last, email],
    )
  ).id;
}
async function shift(o: string, startOffset: string) {
  return (
    await one<{ id: string }>(
      db,
      `insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at) values ($1,'Shift','other','open', now() + $2::interval, now() + $2::interval + interval '2 hours') returning id`,
      [o, startOffset],
    )
  ).id;
}
async function documentFor(o: string, emp: string) {
  const cat = (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 limit 1", [o])).id;
  const path = `${o}/${emp}/${crypto.randomUUID()}.pdf`;
  await db.query("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('employee-documents', $1, $2, '{}')", [path, admin]);
  await db.query(
    "insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type, size_bytes, status) values ($1,$2,$3,$4,'f.pdf','application/pdf',100,'approved')",
    [o, emp, cat, path],
  );
  return path;
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@a.test");
  coord = await createUser(db, "coord@a.test");
  scopedAdmin = await createUser(db, "scoped@a.test");
  worker = await createUser(db, "worker@a.test");
  newbie = await createUser(db, "newbie@a.test");
  twoOrgs = await createUser(db, "two@ab.test");
  otherAdmin = await createUser(db, "admin@b.test");
  org = await as(admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider A", "11111111111")])).id);
  otherOrg = await as(otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider B", "22222222222")])).id);
  await member(org, coord, "coordinator", "coordinator");
  await member(org, worker, "support_worker", "support_worker");
  await member(org, newbie, "support_worker", "support_worker");
  await member(org, twoOrgs, "support_worker", "support_worker");
  await member(otherOrg, twoOrgs, "support_worker", "support_worker");
  await member(org, scopedAdmin, "administrator", "administrator");
  house = (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,'Elm House','sil_home') returning id", [org])).id;
  // A location-scoped administrator (limited to one house).
  await db.query("update public.organisation_memberships set scope_all = false where organisation_id = $1 and user_id = $2", [org, scopedAdmin]);
  await db.query(
    "insert into public.membership_locations (organisation_id, membership_id, location_id) select $1, id, $3 from public.organisation_memberships where organisation_id = $1 and user_id = $2",
    [org, scopedAdmin, house],
  );

  empWorker = await employee(org, worker, "Wes", "Walker", "worker@a.test");
  empNewbie = await employee(org, newbie, "Nina", "New", "newbie@a.test");
  empTwoOrgs = await employee(org, twoOrgs, "Tom", "Two", "two@ab.test");
  empAdmin = await employee(org, admin, "Ada", "Admin", "admin@a.test");
  empPaper = await employee(org, null, "Paul", "Paper", "paul@example.test");

  // Wes has worked (a past shift) and is rostered on a future one; Nina only has a future shift.
  const past = await shift(org, "-3 days");
  const future = await shift(org, "3 days");
  await db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted'),($1,$4,$3,'accepted'),($1,$4,$5,'accepted')", [
    org, past, empWorker, future, empNewbie,
  ]);
  await db.query("insert into public.house_assignments (organisation_id, location_id, employee_id, assignment_type, team_role, starts_on) values ($1,$2,$3,'permanent','member',current_date)", [org, house, empWorker]);
  await db.query(
    "insert into public.invitations (organisation_id, email, role, employee_id, token_hash, invited_by, expires_at) values ($1,'paul@example.test','support_worker',$2,'h1',$3, now() + interval '7 days')",
    [org, empPaper, admin],
  );
  await db.query("insert into auth.sessions (user_id) values ($1),($2)", [worker, twoOrgs]);
  await db.query("insert into auth.refresh_tokens (user_id) values ($1::text)", [worker]);
});

describe("who can remove", () => {
  it("needs users.manage, and only in their own organisation", async () => {
    await expect(remove(coord, empPaper, REASON, "Paul Paper")).rejects.toThrow(/not found/);
    await expect(remove(otherAdmin, empPaper, REASON, "Paul Paper")).rejects.toThrow(/not found/);
    await expect(preview(coord, empPaper)).rejects.toThrow(/not found/);
  });

  it("refuses yourself, a short reason and a wrong name", async () => {
    await expect(remove(admin, empAdmin, REASON, "Ada Admin")).rejects.toThrow(/yourself/);
    await expect(remove(admin, empPaper, "bye", "Paul Paper")).rejects.toThrow(/at least 10/);
    await expect(remove(admin, empPaper, REASON, "Paul")).rejects.toThrow(/full name/);
  });

  it("needs a fresh passkey check once the remover has a passkey", async () => {
    await db.query("insert into auth.mfa_factors (user_id, factor_type, status) values ($1,'webauthn','verified')", [admin]);
    await expect(remove(admin, empPaper, REASON, "Paul Paper", { passkeyAgeMin: 30 })).rejects.toThrow(/STEP_UP_REQUIRED/);
    const blocked = await as(admin, (tx) => tx.query("select private.is_step_up_request('/rpc/remove_employee','POST') x"));
    expect(blocked.rows[0]).toEqual({ x: true });
  });

  it("stops a location-scoped administrator removing someone with wider access", async () => {
    // Wes's membership covers the whole organisation; the scoped admin only one house.
    await expect(remove(scopedAdmin, empWorker, REASON, "Wes Walker")).rejects.toThrow(/greater than yours/);
    expect(await count("select 1 from public.organisation_memberships where user_id = $1", [worker])).toBe(1);
  });
});

describe("preview", () => {
  it("shows what removal will do", async () => {
    const p = await preview(admin, empWorker);
    expect(p).toMatchObject({ name: "Wes Walker", has_history: true, past_shifts: 1, future_shifts: 1, houses: 1, has_account: true, is_self: false, removed: false });
    expect(await preview(admin, empNewbie)).toMatchObject({ has_history: false, future_shifts: 1, past_shifts: 0 });
  });
});

describe("no work history: deleted outright", () => {
  it("removes the record, revokes access and unassigns future shifts", async () => {
    const path = await documentFor(org, empNewbie);
    await db.query("insert into public.notifications (organisation_id, recipient_user_id, type, title) values ($1,$2,'shift_assigned','You have a shift')", [org, newbie]);
    const r = await remove(admin, empNewbie, REASON, "  nina   new ", "passkey");
    expect(r).toMatchObject({ mode: "deleted", future_shifts_unassigned: 1, access_revoked: true, signed_out: true });
    expect(r.files).toEqual([path]);
    expect(await count("select 1 from public.employees where id = $1", [empNewbie])).toBe(0);
    expect(await count("select 1 from public.organisation_memberships where user_id = $1", [newbie])).toBe(0);
    expect(await count("select 1 from public.notifications where recipient_user_id = $1", [newbie])).toBe(0);
    expect(await count("select 1 from public.employee_documents where storage_path = $1", [path])).toBe(0);
    // The file is queued for deletion; the account (their own login) stays.
    expect(await count("select 1 from private.storage_purge_queue where name = $1", [path])).toBe(1);
    expect(await count("select 1 from auth.users where id = $1", [newbie])).toBe(1);
  });

  it("deletes a record with no login and revokes its pending invitation", async () => {
    const r = await remove(admin, empPaper, REASON, "Paul Paper", "passkey");
    expect(r).toMatchObject({ mode: "deleted", access_revoked: false });
    expect(await count("select 1 from public.invitations where employee_id = $1 or email = 'paul@example.test'", [empPaper])).toBe(0);
  });
});

describe("with work history: kept read-only as removed", () => {
  it("revokes access, signs them out, clears contact details and documents, keeps history", async () => {
    const path = await documentFor(org, empWorker);
    const r = await remove(admin, empWorker, REASON, "Wes Walker", "passkey");
    expect(r).toMatchObject({ mode: "archived", future_shifts_unassigned: 1, access_revoked: true, signed_out: true });
    expect(r.files).toEqual([path]);

    const e = await one<Record<string, unknown>>(db, "select * from public.employees where id = $1", [empWorker]);
    expect(e).toMatchObject({ first_name: "Wes", last_name: "Walker", status: "inactive", user_id: null, email: null, phone: null, address_line1: "1 Main St", ndis_screening_number: "WS-123" });
    expect(e.removed_at).not.toBeNull();
    expect(String((e.purge_after as Date).getFullYear())).toBe(String(new Date().getFullYear() + 7));

    expect(await count("select 1 from public.organisation_memberships where user_id = $1", [worker])).toBe(0);
    expect(await count("select 1 from auth.sessions where user_id = $1", [worker])).toBe(0);
    expect(await count("select 1 from auth.refresh_tokens where user_id = $1::text", [worker])).toBe(0);
    expect(await count("select 1 from public.house_assignments where employee_id = $1", [empWorker])).toBe(0);
    expect(await count("select 1 from public.employee_documents where employee_id = $1", [empWorker])).toBe(0);
    // The past shift stays as a record.
    expect(await count("select 1 from public.shift_assignments where employee_id = $1", [empWorker])).toBe(1);
  });

  it("can't be changed, reactivated, re-linked or given new work", async () => {
    await expect(db.query("update public.employees set status = 'active' where id = $1", [empWorker])).rejects.toThrow(/has been removed/);
    await expect(db.query("update public.employees set user_id = $2 where id = $1", [empWorker, worker])).rejects.toThrow(/has been removed/);
    const s = await shift(org, "5 days");
    await expect(db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'offered')", [org, s, empWorker])).rejects.toThrow(
      /has been removed/,
    );
    await expect(remove(admin, empWorker, REASON, "Wes Walker", "passkey")).rejects.toThrow(/already been removed/);
  });

  it("a re-invited person gets a new, separate record", async () => {
    await member(org, worker, "support_worker", "support_worker");
    const fresh = await one<{ id: string }>(db, "select private.ensure_employee_for_member($1,$2) id", [org, worker]);
    expect(fresh.id).not.toBe(empWorker);
    await db.query("delete from public.organisation_memberships where organisation_id = $1 and user_id = $2", [org, worker]);
  });

  it("records one audit entry with counts, and the automatic entries hold no personal details", async () => {
    const a = await one<{ action: string; changes: Record<string, unknown>; reason: string }>(
      db,
      "select action, changes, reason from public.audit_logs where entity_id = $1 and action = 'employee_removed'",
      [empWorker],
    );
    expect(a.reason).toBe(REASON);
    expect(a.changes).toMatchObject({ mode: "archived", future_shifts_unassigned: 1 });
    const rowAudit = await one<{ changes: Record<string, unknown> }>(
      db,
      "select changes from public.audit_logs where entity_type = 'employees' and entity_id = $1 and action = 'update' order by id desc limit 1",
      [empWorker],
    );
    expect(Object.keys(rowAudit.changes)).toContain("phone");
    expect(JSON.stringify(rowAudit.changes)).not.toContain("0400");
  });

  it("tells the people who roster that shifts need cover", async () => {
    expect(await count("select 1 from public.notifications where recipient_user_id = $1 and title = 'Shifts need cover'", [coord])).toBeGreaterThan(0);
  });
});

describe("someone who also works for another organisation", () => {
  it("loses access here but stays signed in and a member elsewhere", async () => {
    const r = await remove(admin, empTwoOrgs, REASON, "Tom Two", "passkey");
    expect(r).toMatchObject({ mode: "deleted", access_revoked: true, signed_out: false });
    expect(await count("select 1 from public.organisation_memberships where user_id = $1 and organisation_id = $2", [twoOrgs, otherOrg])).toBe(1);
    expect(await count("select 1 from auth.sessions where user_id = $1", [twoOrgs])).toBe(1);
  });
});

describe("files", () => {
  it("only users.manage holders of that organisation can delete queued files, then the queue clears", async () => {
    const names = await as(admin, async (tx) => (await tx.query<{ n: string }>("select public.pending_storage_purge($1) n", [org])).rows.map((r) => r.n));
    expect(names.length).toBeGreaterThan(0);
    const otherSees = await as(otherAdmin, async (tx) => (await tx.query("select public.pending_storage_purge($1)", [org])).rows.length);
    expect(otherSees).toBe(0);
    // Another organisation's admin can't delete them.
    await as(otherAdmin, (tx) => tx.query("delete from storage.objects where bucket_id = 'employee-documents' and name = any($1)", [names]));
    expect(await count("select 1 from storage.objects where name = any($1)", [names])).toBe(names.length);
    await expect(as(otherAdmin, (tx) => tx.query("select public.complete_storage_purge($1)", [org]))).rejects.toThrow(/Not authorised/);
    // This organisation's admin can (the Storage API does this delete with their token).
    await as(admin, (tx) => tx.query("delete from storage.objects where bucket_id = 'employee-documents' and name = any($1)", [names]));
    expect(await count("select 1 from storage.objects where name = any($1)", [names])).toBe(0);
    const cleared = await as(admin, async (tx) => (await one<{ n: number }>(tx, "select public.complete_storage_purge($1) n", [org])).n);
    expect(cleared).toBe(names.length);
  });

  it("files still in use by a document can never be deleted this way", async () => {
    const live = await documentFor(org, empAdmin);
    await db.query("insert into private.storage_purge_queue (bucket, name, organisation_id, reason) values ('employee-documents',$1,$2,'test')", [live, org]);
    await as(admin, (tx) => tx.query("delete from storage.objects where bucket_id = 'employee-documents' and name = $1", [live]));
    expect(await count("select 1 from storage.objects where name = $1", [live])).toBe(1);
    await db.query("delete from private.storage_purge_queue where name = $1", [live]);
  });
});

describe("after the retention period", () => {
  it("anonymises removed records whose date has passed, and only those", async () => {
    await db.transaction(async (tx) => {
      await tx.query("select set_config('careroster.employee_purge','on',true)");
      await tx.query("update public.employees set purge_after = current_date - 1 where id = $1", [empWorker]);
    });
    const n = await one<{ n: number }>(db, "select private.purge_removed_employees() n");
    expect(n.n).toBe(1);
    const e = await one<Record<string, unknown>>(db, "select first_name, last_name, address_line1, ndis_screening_number, purged_at from public.employees where id = $1", [empWorker]);
    expect(e).toMatchObject({ first_name: "Former", last_name: "employee", address_line1: null, ndis_screening_number: null });
    expect(e.purged_at).not.toBeNull();
    // History still points at the (now anonymous) record.
    expect(await count("select 1 from public.shift_assignments where employee_id = $1", [empWorker])).toBe(1);
    // Running it again changes nothing; records not yet due are never touched.
    expect((await one<{ n: number }>(db, "select private.purge_removed_employees() n")).n).toBe(0);
    expect(await count("select 1 from public.employees where purged_at is not null")).toBe(1);
    // Not callable by users.
    await expect(as(admin, (tx) => tx.query("select private.purge_removed_employees()"))).rejects.toThrow();
  });
});
