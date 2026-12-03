import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, orgB: string, emp: string, emp2: string, participant: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[] = []) => expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow();

const tomorrow = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const payload = (extra: Record<string, unknown>) => ({
  title: "Morning support", date: tomorrow(), start_time: "09:00", end_time: "12:00", status: "open",
  participant_ids: [participant], required_workers: 1, ...extra,
});

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@f.test");
  coord = await createUser(db, "coord@f.test");
  worker = await createUser(db, "worker@f.test");
  worker2 = await createUser(db, "worker2@f.test");
  adminB = await createUser(db, "admin@fb.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Found A", "55555555555")])).id);
  orgB = await asUser(db, adminB, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Found B", "66666666666")])).id);
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Wes','W','cleared','2030-01-01') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry) values ($1,$2,'Oli','O','cleared','2030-01-01') returning id", [org, worker2])).id;
    participant = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01') returning id", [org])).id;
  });
}, 60_000);

describe("support types", () => {
  it("every new organisation starts with the ten standard support types, visible only to its members", async () => {
    const mine = await rows<{ name: string }>(worker, "select name from public.support_types where organisation_id = $1", [org]);
    expect(mine).toHaveLength(10);
    expect(await rows(adminB, "select 1 from public.support_types where organisation_id = $1", [org])).toHaveLength(0);
  });

  it("only administrators configure support types", async () => {
    await fails(coord, "insert into public.support_types (organisation_id, name) values ($1, 'SIL')", [org]);
    await fails(worker, "insert into public.support_types (organisation_id, name) values ($1, 'SIL')", [org]);
    const st = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "insert into public.support_types (organisation_id, name, category) values ($1, 'Supported Independent Living', 'daily_living_support') returning id", [org])).id);
    await asUser(db, admin, (tx) => tx.query("insert into public.support_type_requirements (organisation_id, support_type_id, kind) values ($1,$2,'first_aid')", [org, st]));
    expect(await rows(coord, "select kind from public.support_type_requirements where support_type_id = $1", [st])).toEqual([{ kind: "first_aid" }]);
  });

  it("a shift takes its category from the support type; another provider's support type is refused", async () => {
    const st = (await rows<{ id: string }>(admin, "select id from public.support_types where organisation_id = $1 and name = 'Supported Independent Living'", [org]))[0].id;
    const r = await asUser(db, coord, async (tx) => (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1,$2) r", [org, payload({ support_type_id: st })])).r);
    const s = (await rows<{ category: string; support_type_id: string; contact_user_id: string }>(coord, "select category, support_type_id, contact_user_id from public.shifts where id = $1", [r.shift_ids[0]]))[0];
    expect(s).toEqual({ category: "daily_living_support", support_type_id: st, contact_user_id: coord });

    const foreign = (await rows<{ id: string }>(adminB, "select id from public.support_types where organisation_id = $1 limit 1", [orgB]))[0].id;
    await fails(coord, "select public.save_shift($1,$2)", [org, payload({ support_type_id: foreign })]);
  });

  it("older callers that send only a category still get a matching support type", async () => {
    const r = await asUser(db, coord, async (tx) => (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1,$2) r", [org, payload({ category: "transport" })])).r);
    const s = (await rows<{ name: string }>(coord, "select st.name from public.shifts s join public.support_types st on st.id = s.support_type_id where s.id = $1", [r.shift_ids[0]]))[0];
    expect(s.name).toBe("Transport");
  });

  it("allocation flags workers missing a credential the support type requires", async () => {
    const st = (await rows<{ id: string }>(admin, "select id from public.support_types where organisation_id = $1 and name = 'Supported Independent Living'", [org]))[0].id;
    const r = await asUser(db, coord, async (tx) => (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1,$2) r", [org, payload({ support_type_id: st })])).r);
    const codes = async () =>
      (await rows<{ c: { code: string }[] }>(coord, "select public.get_shift_conflicts($1,$2) c", [r.shift_ids[0], emp]))[0].c.map((x) => x.code);
    expect(await codes()).toContain("missing_credential");
    // An expired certificate doesn't count; a current one does.
    await asUser(db, admin, (tx) => tx.query("insert into public.employee_certifications (organisation_id, employee_id, kind, name, expires_on) values ($1,$2,'first_aid','HLTAID011','2020-01-01')", [org, emp]));
    expect(await codes()).toContain("missing_credential");
    await asUser(db, admin, (tx) => tx.query("insert into public.employee_certifications (organisation_id, employee_id, kind, name, expires_on) values ($1,$2,'first_aid','HLTAID011','2030-01-01')", [org, emp]));
    expect(await codes()).not.toContain("missing_credential");
  });

  it("the contact person must be an administrator or coordinator of the organisation", async () => {
    await fails(coord, "select public.save_shift($1,$2)", [org, payload({ category: "other", contact_user_id: worker })]);
    await fails(coord, "select public.save_shift($1,$2)", [org, payload({ category: "other", contact_user_id: adminB })]);
  });
});

describe("service locations", () => {
  it("administrators create locations; coordinators and other providers cannot", async () => {
    await fails(coord, "insert into public.service_locations (organisation_id, name) values ($1, 'Doveton SIL')", [org]);
    const loc = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "insert into public.service_locations (organisation_id, name, kind) values ($1, 'Doveton SIL', 'sil_home') returning id", [org])).id);
    expect(await rows(adminB, "select 1 from public.service_locations where id = $1", [loc])).toHaveLength(0);
    // A provider can't put its shift at another provider's location.
    await fails(adminB, "select public.save_shift($1,$2)", [orgB, { ...payload({ category: "other", service_location_id: loc }), participant_ids: [] }]);
  });
});

describe("participant alerts and goals", () => {
  let shift: string;
  beforeAll(async () => {
    await asUser(db, admin, async (tx) => {
      await tx.query("insert into public.participant_alerts (organisation_id, participant_id, severity, title) values ($1,$2,'critical','Anaphylaxis — carries EpiPen')", [org, participant]);
      await tx.query("insert into public.participant_goals (organisation_id, participant_id, goal) values ($1,$2,'Cook a meal independently')", [org, participant]);
    });
    const r = await asUser(db, coord, async (tx) => (await one<{ r: { shift_ids: string[] } }>(tx, "select public.save_shift($1,$2) r", [org, payload({ category: "personal_care" })])).r);
    shift = r.shift_ids[0];
    await asUser(db, admin, (tx) => tx.query("select public.assign_worker($1,$2,'offer','Testing allocation')", [shift, emp]));
  });

  it("an offered worker cannot see alerts or goals yet", async () => {
    expect(await rows(worker, "select 1 from public.participant_alerts where participant_id = $1", [participant])).toHaveLength(0);
    expect(await rows(worker, "select 1 from public.participant_goals where participant_id = $1", [participant])).toHaveLength(0);
  });

  it("after accepting, the worker sees them; other workers still don't; workers can't write them", async () => {
    const a = (await rows<{ id: string }>(worker, "select id from public.shift_assignments where shift_id = $1", [shift]))[0].id;
    await asUser(db, worker, (tx) => tx.query("select public.respond_to_shift_offer($1, true)", [a]));
    expect(await rows(worker, "select title from public.participant_alerts where participant_id = $1", [participant])).toEqual([{ title: "Anaphylaxis — carries EpiPen" }]);
    expect(await rows(worker, "select goal from public.participant_goals where participant_id = $1", [participant])).toHaveLength(1);
    expect(await rows(worker2, "select 1 from public.participant_alerts where participant_id = $1", [participant])).toHaveLength(0);
    await fails(worker, "insert into public.participant_alerts (organisation_id, participant_id, title) values ($1,$2,'x alert')", [org, participant]);
  });

  it("the shift timeline records each step and is visible to the allocated worker only", async () => {
    const ev = await rows<{ event: string }>(worker, "select event from public.shift_events where shift_id = $1 order by id", [shift]);
    expect(ev.map((e) => e.event)).toEqual(["created", "published", "offered", "accepted"]);
    expect(await rows(worker2, "select 1 from public.shift_events where shift_id = $1", [shift])).toHaveLength(0);
    await fails(coord, "insert into public.shift_events (organisation_id, shift_id, event) values ($1,$2,'completed')", [org, shift]);
    await asUser(db, coord, (tx) => tx.query("delete from public.shift_events where shift_id = $1", [shift])).catch(() => undefined);
    expect(await rows(coord, "select 1 from public.shift_events where shift_id = $1", [shift])).toHaveLength(4);
  });
});

describe("worker profile", () => {
  it("a worker can update their own phone and address only", async () => {
    await asUser(db, worker, (tx) => tx.query("select public.update_my_contact_details($1,$2)", [org, { phone: "0400000000", suburb: "Doveton", state: "VIC", postcode: "3177" }]));
    const me = (await rows<{ phone: string; suburb: string; ndis_screening_status: string }>(admin, "select phone, suburb, ndis_screening_status from public.employees where id = $1", [emp]))[0];
    expect(me).toEqual({ phone: "0400000000", suburb: "Doveton", ndis_screening_status: "cleared" });
    const other = (await rows<{ phone: string | null }>(admin, "select phone from public.employees where id = $1", [emp2]))[0];
    expect(other.phone).toBeNull();
    // Direct edits to their own employee record change nothing (administrators only).
    await asUser(db, worker, (tx) => tx.query("update public.employees set position = 'Manager' where id = $1", [emp])).catch(() => undefined);
    expect((await rows<{ position: string | null }>(admin, "select position from public.employees where id = $1", [emp]))[0].position).toBeNull();
  });
});
