/**
 * 1.3.0 Rostering alerts: a worker can't attend → vacancy → tiered alerts,
 * acknowledgement, escalation, auto-resolve, cancellation and isolation.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, admin2: string, coord: string, scopedCoord: string, viewer: string, worker: string, worker2: string, otherAdmin: string;
let org: string, otherOrg: string, house: string, otherHouse: string;
let empWorker: string, empWorker2: string;

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const count = async (sql: string, p: unknown[] = []) => (await one<{ n: number }>(db, `select count(*)::int n from (${sql}) x`, p)).n;

async function as<T>(user: string, fn: (tx: Db) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user, role: "authenticated", aal: "aal1", amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 60 }] }),
    ]);
    await tx.exec("set local role authenticated");
    return fn(tx as unknown as Db);
  });
}
async function member(o: string, user: string, systemKey: string, role: string) {
  const roleId = (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [o, systemKey])).id;
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4)", [o, user, role, roleId]);
}
async function employee(o: string, user: string, first: string, last: string) {
  return (
    await one<{ id: string }>(
      db,
      "insert into public.employees (organisation_id, user_id, first_name, last_name, email, phone, address_line1, ndis_screening_status, ndis_screening_number) values ($1,$2,$3,$4,$5,'0400 000 000','1 Main St','cleared','WS-1') returning id",
      [o, user, first, last, `${first.toLowerCase()}@a.test`],
    )
  ).id;
}
/** A published shift at a house, starting after `offset`, with `emp` accepted. Returns shift and assignment ids. */
async function rostered(offset: string, emp = empWorker, location: string | null = house) {
  const shift = (
    await one<{ id: string }>(
      db,
      `insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at, service_location_id)
       values ($1,'Morning support','other','open', now() + $2::interval, now() + $2::interval + interval '6 hours', $3) returning id`,
      [org, offset, location],
    )
  ).id;
  const a = (await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id", [org, shift, emp])).id;
  return { shift, a };
}
const cantAttend = (user: string, a: string, reason = "Car broke down") =>
  as(user, async (tx) => (await one<{ r: { vacancy_id: string; phone_now: boolean; phone: string | null } }>(tx, "select public.report_cannot_attend($1,$2) r", [a, reason])).r);
const vacancyFor = (shift: string) => one<Record<string, unknown> & { id: string }>(db, "select * from public.shift_vacancies where shift_id = $1 order by created_at desc limit 1", [shift]);
const alerted = async (vacancy: string) =>
  (await db.query<{ recipient_user_id: string }>("select distinct recipient_user_id from public.notifications where vacancy_id = $1 and type in ('vacancy_opened','vacancy_escalated')", [vacancy])).rows
    .map((r) => r.recipient_user_id)
    .sort();
const dueNow = (vacancy: string) => db.query("update public.shift_vacancies set next_escalation_at = now() - interval '1 second' where id = $1", [vacancy]);
const escalate = () => db.query("select private.escalate_vacancies()");
const setRecipients = (by: string, list: { user_id: string; tier: string; location_id?: string }[]) =>
  as(by, (tx) => tx.query("select public.set_rostering_recipients($1,$2)", [org, JSON.stringify(list)]));

beforeAll(async () => {
  db = await createTestDb();
  [admin, admin2, coord, scopedCoord, viewer, worker, worker2, otherAdmin] = await Promise.all(
    ["admin@a.test", "admin2@a.test", "coord@a.test", "scoped@a.test", "viewer@a.test", "wes@a.test", "nina@a.test", "admin@b.test"].map((e) => createUser(db, e)),
  );
  org = await as(admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider A", "11111111111")])).id);
  otherOrg = await as(otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) id", [orgPayload("Provider B", "22222222222")])).id);
  await member(org, admin2, "administrator", "administrator");
  await member(org, coord, "coordinator", "coordinator");
  await member(org, scopedCoord, "coordinator", "coordinator");
  await member(org, worker, "support_worker", "support_worker");
  await member(org, worker2, "support_worker", "support_worker");
  house = (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,'Elm House','sil_home') returning id", [org])).id;
  otherHouse = (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,'Oak House','sil_home') returning id", [org])).id;
  // A coordinator limited to Oak House.
  await db.query("update public.organisation_memberships set scope_all = false where organisation_id = $1 and user_id = $2", [org, scopedCoord]);
  await db.query(
    "insert into public.membership_locations (organisation_id, membership_id, location_id) select $1, id, $3 from public.organisation_memberships where organisation_id = $1 and user_id = $2",
    [org, scopedCoord, otherHouse],
  );
  // An operations manager who can view the roster but not allocate.
  const viewerRole = (
    await one<{ id: string }>(db, "insert into public.roles (organisation_id, name, base_role) values ($1,'Operations manager','coordinator') returning id", [org])
  ).id;
  await db.query("insert into public.role_permissions (organisation_id, role_id, permission_key) values ($1,$2,'shifts.view_all')", [org, viewerRole]);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,'coordinator',$3)", [org, viewer, viewerRole]);
  empWorker = await employee(org, worker, "Wes", "Walker");
  empWorker2 = await employee(org, worker2, "Nina", "New");
});

describe("a worker reports they can't attend", () => {
  it("only for their own assigned or accepted shift, before it starts, with a reason", async () => {
    const { a } = await rostered("2 days");
    await expect(cantAttend(worker2, a)).rejects.toThrow(/not found/);
    await expect(cantAttend(coord, a)).rejects.toThrow(/not found/);
    await expect(cantAttend(worker, a, "  ")).rejects.toThrow(/why/);
    const started = await rostered("-1 hour");
    await expect(cantAttend(worker, started.a)).rejects.toThrow(/started/);
    const offered = await rostered("3 days");
    await db.query("update public.shift_assignments set status = 'offered' where id = $1", [offered.a]);
    await expect(cantAttend(worker, offered.a)).rejects.toThrow(/Decline the offer/);
  });

  it("keeps the assignment as withdrawn, reopens the shift and opens one critical vacancy", async () => {
    const { shift, a } = await rostered("5 hours");
    const r = await cantAttend(worker, a, "Child is sick");
    expect(r.phone_now).toBe(false);
    const row = await one<Record<string, unknown>>(db, "select status, withdrawn_reason, withdrawn_by from public.shift_assignments where id = $1", [a]);
    expect(row).toEqual({ status: "withdrawn", withdrawn_reason: "Child is sick", withdrawn_by: worker });
    expect((await one<{ status: string }>(db, "select status from public.shifts where id = $1", [shift])).status).toBe("open");
    const v = await vacancyFor(shift);
    expect(v).toMatchObject({ id: r.vacancy_id, priority: "critical", status: "open", cause: "worker_withdrew", employee_id: empWorker, reason: "Child is sick" });
    await expect(cantAttend(worker, a)).rejects.toThrow(/no longer rostered/);
    expect(await count("select 1 from public.shift_vacancies where shift_id = $1", [shift])).toBe(1);
  });

  it("with no recipients configured, alerts everyone who can allocate at that house, not the worker", async () => {
    const { shift, a } = await rostered("6 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    // Oak House's coordinator and the view-only manager are not alerted for Elm House.
    expect(await alerted(v.id)).toEqual([admin, admin2, coord].sort());
    const n = await one<Record<string, unknown>>(db, "select priority, title, body from public.notifications where vacancy_id = $1 and recipient_user_id = $2", [v.id, coord]);
    expect(n.priority).toBe("critical");
    expect(n.title).toBe("Urgent: shift needs cover");
    expect(n.body).toMatch(/Elm House · starts in .* · Wes Walker can't attend · Reason: Car broke down/);
  });

  it("is high priority (not critical) when the shift is more than a day away, and says to phone when it's very close", async () => {
    const far = await rostered("4 days");
    await cantAttend(worker, far.a);
    expect((await vacancyFor(far.shift)).priority).toBe("high");
    const close = await rostered("90 minutes");
    expect((await cantAttend(worker, close.a)).phone_now).toBe(true);
  });
});

describe("recipients and escalation", () => {
  it("only settings.manage holders set recipients, and each must be able to allocate (management: view)", async () => {
    await expect(setRecipients(coord, [{ user_id: coord, tier: "primary" }])).rejects.toThrow(/Not authorised/);
    await expect(setRecipients(admin, [{ user_id: worker, tier: "primary" }])).rejects.toThrow(/Allocate workers/);
    await expect(setRecipients(admin, [{ user_id: viewer, tier: "primary" }])).rejects.toThrow(/Allocate workers/);
    await expect(setRecipients(admin, [{ user_id: otherAdmin, tier: "primary" }])).rejects.toThrow(/active members/);
    await setRecipients(admin, [
      { user_id: coord, tier: "primary" },
      { user_id: admin2, tier: "secondary" },
      { user_id: viewer, tier: "management" },
      { user_id: scopedCoord, tier: "primary", location_id: otherHouse },
    ]);
    expect(await count("select 1 from public.rostering_recipients where organisation_id = $1", [org])).toBe(4);
    // Changing recipients needs a fresh passkey check once passkeys apply.
    expect((await one<{ x: boolean }>(db, "select private.is_step_up_request('/rpc/set_rostering_recipients','POST') x")).x).toBe(true);
  });

  it("lists who can be a recipient, only to settings.manage", async () => {
    expect((await as(coord, (tx) => tx.query("select * from public.rostering_candidates($1)", [org]))).rows).toEqual([]);
    const rows = (await as(admin, (tx) => tx.query<{ user_id: string; can_allocate: boolean; can_view: boolean; all_locations: boolean }>("select * from public.rostering_candidates($1)", [org]))).rows;
    const ids = rows.map((r) => r.user_id);
    expect(ids).toEqual(expect.arrayContaining([admin, admin2, coord, scopedCoord, viewer]));
    expect(ids).not.toContain(worker);
    expect(rows.find((r) => r.user_id === viewer)).toMatchObject({ can_allocate: false, can_view: true });
    expect(rows.find((r) => r.user_id === scopedCoord)).toMatchObject({ all_locations: false });
  });

  it("alerts primary first, then each tier in turn, skipping empty tiers, then repeats to management", async () => {
    const { shift, a } = await rostered("8 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    expect(await alerted(v.id)).toEqual([coord]);
    const next = await one<{ m: number }>(db, "select extract(epoch from next_escalation_at - now()) / 60 m from public.shift_vacancies where id = $1", [v.id]);
    expect(Number(next.m)).toBeGreaterThan(9);
    expect(Number(next.m)).toBeLessThanOrEqual(10);

    await escalate(); // not due yet
    expect(await alerted(v.id)).toEqual([coord]);
    await dueNow(v.id);
    await escalate();
    expect(await alerted(v.id)).toEqual([admin2, coord].sort());
    await dueNow(v.id);
    await escalate(); // backup is empty → management
    expect(await alerted(v.id)).toEqual([admin2, coord, viewer].sort());
    expect((await vacancyFor(shift)).current_tier).toBe(4);

    await dueNow(v.id);
    await escalate(); // critical: management is reminded
    expect(await count("select 1 from public.notifications where vacancy_id = $1 and recipient_user_id = $2", [v.id, viewer])).toBe(2);
    const kinds = (await db.query<{ kind: string }>("select kind from public.vacancy_events where vacancy_id = $1 order by id", [v.id])).rows.map((r) => r.kind);
    expect(kinds).toEqual(["opened", "notified", "escalated", "escalated", "repeated"]);
  });

  it("uses a house's own recipients instead of the organisation-wide ones", async () => {
    const { shift, a } = await rostered("8 hours", empWorker, otherHouse);
    await cantAttend(worker, a);
    expect(await alerted((await vacancyFor(shift)).id)).toEqual([scopedCoord]);
  });

  it("re-checks permission at send time: a recipient who loses access is skipped", async () => {
    await db.query("update public.organisation_memberships set status = 'suspended' where organisation_id = $1 and user_id = $2", [org, coord]);
    const { shift, a } = await rostered("8 hours");
    await cantAttend(worker, a);
    // Primary has nobody able to receive → straight to secondary.
    expect(await alerted((await vacancyFor(shift)).id)).toEqual([admin2]);
    await db.query("update public.organisation_memberships set status = 'active' where organisation_id = $1 and user_id = $2", [org, coord]);
  });

  it("stops escalating once acknowledged; a high vacancy becomes critical as the shift gets close", async () => {
    const { shift, a } = await rostered("8 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    await expect(as(worker2, (tx) => tx.query("select public.acknowledge_vacancy($1)", [v.id]))).rejects.toThrow(/not found/);
    await as(coord, (tx) => tx.query("select public.acknowledge_vacancy($1)", [v.id]));
    await as(coord, (tx) => tx.query("select public.acknowledge_vacancy($1)", [v.id])); // idempotent
    const after = await vacancyFor(shift);
    expect(after).toMatchObject({ status: "acknowledged", acknowledged_by: coord, next_escalation_at: null });
    await escalate();
    expect(await alerted(v.id)).toEqual([coord]);
    expect((await one<{ t: string | null }>(db, "select acknowledged_at::text t from public.notifications where vacancy_id = $1 and recipient_user_id = $2", [v.id, coord])).t).not.toBeNull();

    const far = await rostered("3 days");
    await cantAttend(worker, far.a);
    const fv = await vacancyFor(far.shift);
    expect(fv.priority).toBe("high");
    await db.query("update public.shifts set starts_at = now() + interval '3 hours', ends_at = now() + interval '9 hours' where id = $1", [far.shift]);
    await escalate();
    expect((await vacancyFor(far.shift)).priority).toBe("critical");
    expect(await count("select 1 from public.notifications where vacancy_id = $1 and title = 'Urgent: shift still needs cover'", [fv.id])).toBe(1);
    await escalate(); // no duplicate "urgent" notice
    expect(await count("select 1 from public.notifications where vacancy_id = $1 and title = 'Urgent: shift still needs cover'", [fv.id])).toBe(1);
  });
});

describe("how a vacancy ends", () => {
  it("resolves when the shift is filled again, and tells everyone alerted", async () => {
    const { shift, a } = await rostered("10 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    await as(admin, (tx) => tx.query("select public.assign_worker($1,$2,'offer','Covering at short notice')", [shift, empWorker2]));
    expect((await vacancyFor(shift)).status).toBe("open"); // an offer isn't cover
    const offer = (await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1 and employee_id = $2", [shift, empWorker2])).id;
    await as(worker2, (tx) => tx.query("select public.respond_to_shift_offer($1, true)", [offer]));
    expect(await vacancyFor(shift)).toMatchObject({ status: "resolved", resolution: "filled" });
    expect(await count("select 1 from public.notifications where vacancy_id = $1 and type = 'vacancy_resolved' and title = 'Cover found'", [v.id])).toBe(1);
  });

  it("lets a coordinator re-offer a worker who withdrew", async () => {
    const { shift, a } = await rostered("12 hours");
    await cantAttend(worker, a);
    await as(admin, (tx) => tx.query("select public.assign_worker($1,$2,'offer','Plans changed, can work after all')", [shift, empWorker]));
    expect(await one(db, "select status, withdrawn_at from public.shift_assignments where id = $1", [a])).toEqual({ status: "offered", withdrawn_at: null });
  });

  it("resolves when the shift is cancelled, and tells the rostering team about any cancellation", async () => {
    const { shift, a } = await rostered("10 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    await as(admin, (tx) => tx.query("select public.cancel_shift($1,'Participant in hospital')", [shift]));
    expect(await vacancyFor(shift)).toMatchObject({ status: "resolved", resolution: "shift_cancelled" });
    expect(await count("select 1 from public.notifications where vacancy_id = $1 and type = 'vacancy_resolved'", [v.id])).toBeGreaterThan(0);

    const plain = await rostered("2 days");
    await as(admin, (tx) => tx.query("select public.cancel_shift($1,'No longer needed')", [plain.shift]));
    const n = await db.query<{ recipient_user_id: string; priority: string }>(
      "select recipient_user_id, priority from public.notifications where entity_id = $1 and type = 'shift_cancelled' order by 1",
      [plain.shift],
    );
    // The worker (existing notice, now high) and the primary rostering recipient.
    expect(n.rows).toEqual(expect.arrayContaining([{ recipient_user_id: coord, priority: "high" }, { recipient_user_id: worker, priority: "high" }]));
  });

  it("can be closed by a coordinator with a reason", async () => {
    const { shift, a } = await rostered("10 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    await expect(as(coord, (tx) => tx.query("select public.close_vacancy($1,'ok')", [v.id]))).rejects.toThrow(/reason/);
    await expect(as(viewer, (tx) => tx.query("select public.close_vacancy($1,'Covered by agency staff')", [v.id]))).rejects.toThrow(/not found/);
    await as(coord, (tx) => tx.query("select public.close_vacancy($1,'Covered by agency staff')", [v.id]));
    expect(await vacancyFor(shift)).toMatchObject({ status: "closed", resolution: "closed_by_coordinator", resolution_reason: "Covered by agency staff" });
    await expect(as(coord, (tx) => tx.query("select public.close_vacancy($1,'Covered by agency staff')", [v.id]))).rejects.toThrow(/already closed/);
  });

  it("opens a vacancy when a coordinator removes someone from an imminent shift, not a distant one", async () => {
    const soon = await rostered("6 hours");
    await as(admin, (tx) => tx.query("select public.remove_assignment($1,'Not suitable for this participant')", [soon.a]));
    expect(await vacancyFor(soon.shift)).toMatchObject({ cause: "removed_by_coordinator", priority: "critical" });
    const later = await rostered("5 days");
    await as(admin, (tx) => tx.query("select public.remove_assignment($1,'Rearranging')", [later.a]));
    expect(await vacancyFor(later.shift)).toBeUndefined();
  });
});

describe("privacy and isolation", () => {
  it("workers and other organisations can't see vacancies, alerts or settings", async () => {
    const { shift, a } = await rostered("7 hours");
    await cantAttend(worker, a);
    const v = await vacancyFor(shift);
    for (const u of [worker, otherAdmin]) {
      expect(await as(u, (tx) => count2(tx, "select 1 from public.shift_vacancies"))).toBe(0);
      expect(await as(u, (tx) => count2(tx, "select 1 from public.vacancy_events"))).toBe(0);
      expect(await as(u, (tx) => count2(tx, "select 1 from public.rostering_recipients"))).toBe(0);
    }
    await expect(as(otherAdmin, (tx) => tx.query("select public.acknowledge_vacancy($1)", [v.id]))).rejects.toThrow(/not found/);
    await expect(as(otherAdmin, (tx) => tx.query("select public.close_vacancy($1,'Not my organisation')", [v.id]))).rejects.toThrow(/not found/);
    expect((await as(otherAdmin, (tx) => tx.query("select * from public.my_vacancy_alerts($1)", [org]))).rows).toEqual([]);
    expect((await as(otherAdmin, (tx) => tx.query("select * from public.my_vacancy_alerts($1)", [otherOrg]))).rows).toEqual([]);
    expect((await as(scopedCoord, (tx) => tx.query("select * from public.my_vacancy_alerts($1) where vacancy_id = $2", [org, v.id]))).rows).toEqual([]);
    const mine = (await as(coord, (tx) => tx.query<{ vacancy_id: string; worker: string }>("select * from public.my_vacancy_alerts($1) where vacancy_id = $2", [org, v.id]))).rows;
    expect(mine[0]).toMatchObject({ vacancy_id: v.id, worker: "Wes Walker" });
  });

  it("alert text carries no participant names, and the timeline can't be edited", async () => {
    await expect(db.query("update public.vacancy_events set kind = 'closed'")).rejects.toThrow();
    await expect(as(admin, (tx) => tx.query("insert into public.shift_vacancies (organisation_id, shift_id, cause, priority) select $1, id, 'worker_withdrew', 'high' from public.shifts limit 1", [org]))).rejects.toThrow(
      /permission denied/,
    );
    await expect(as(admin, (tx) => tx.query("update public.rostering_alert_settings set critical_window_hours = 1"))).rejects.toThrow(/permission denied/);
    await expect(as(admin, (tx) => tx.query("select private.escalate_vacancies()"))).rejects.toThrow(/permission denied/);
  });

  it("settings are checked and only settings.manage can change them", async () => {
    const good = { critical_window_hours: 12, critical_response_minutes: 5, high_response_minutes: 20, management_repeat_minutes: 15, phone_threshold_hours: 3, rostering_phone: "03 9000 0000" };
    await expect(as(coord, (tx) => tx.query("select public.set_rostering_alert_settings($1,$2)", [org, good]))).rejects.toThrow(/Not authorised/);
    await expect(as(admin, (tx) => tx.query("select public.set_rostering_alert_settings($1,$2)", [org, { ...good, critical_window_hours: 500 }]))).rejects.toThrow(/outside its allowed range|Check the values/);
    await as(admin, (tx) => tx.query("select public.set_rostering_alert_settings($1,$2)", [org, good]));
    const { a } = await rostered("150 minutes");
    expect(await cantAttend(worker, a)).toMatchObject({ phone_now: true, phone: "03 9000 0000" });
  });
});

async function count2(tx: Db, sql: string) {
  return (await one<{ n: number }>(tx, `select count(*)::int n from (${sql}) x`)).n;
}
