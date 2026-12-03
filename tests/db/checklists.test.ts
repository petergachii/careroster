import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, worker: string, worker2: string, adminB: string;
let org: string, emp: string, emp2: string, pat: string, otherPat: string, personalCare: string, transport: string;
let shift: string, assignment: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const rows = async <T>(user: string, sql: string, p: unknown[] = []) => asUser(db, user, async (tx) => (await tx.query<T>(sql, p)).rows);
const fails = (user: string, sql: string, p: unknown[], msg?: RegExp) => expect(asUser(db, user, (tx) => tx.query(sql, p))).rejects.toThrow(msg);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@ck.test");
  coord = await createUser(db, "coord@ck.test");
  worker = await createUser(db, "worker@ck.test");
  worker2 = await createUser(db, "worker2@ck.test");
  adminB = await createUser(db, "admin@ckb.test");
  org = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Check A", "12121212121")])).id);
  await asUser(db, adminB, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("Check B", "13131313131")]));
  await asUser(db, admin, async (tx) => {
    await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'coordinator'),($1,$3,'support_worker'),($1,$4,'support_worker')", [org, coord, worker, worker2]);
    emp = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Wes','W','cleared') returning id", [org, worker])).id;
    emp2 = (await one<{ id: string }>(tx, "insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Oli','O','cleared') returning id", [org, worker2])).id;
    pat = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat','P','1990-01-01') returning id", [org])).id;
    otherPat = (await one<{ id: string }>(tx, "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Quinn','Q','1990-01-01') returning id", [org])).id;
    personalCare = (await one<{ id: string }>(tx, "select id from public.support_types where organisation_id = $1 and name = 'Personal care'", [org])).id;
    transport = (await one<{ id: string }>(tx, "select id from public.support_types where organisation_id = $1 and name = 'Transport'", [org])).id;
  });

  // Templates: one by support type, one for this participant, one for another participant, one for another support type.
  await asUser(db, admin, async (tx) => {
    const t1 = (await one<{ id: string }>(tx, "insert into public.checklist_templates (organisation_id, name, support_type_id) values ($1,'Personal care routine',$2) returning id", [org, personalCare])).id;
    await tx.query(
      `insert into public.checklist_template_items (organisation_id, template_id, position, label, requires_explanation, required_credential) values
       ($1,$2,1,'Shower and dress',true,null), ($1,$2,2,'Give morning medication',true,'medication'), ($1,$2,3,'Note skin condition',false,null)`,
      [org, t1],
    );
    const t2 = (await one<{ id: string }>(tx, "insert into public.checklist_templates (organisation_id, name, participant_id) values ($1,'Pat''s preferences',$2) returning id", [org, pat])).id;
    await tx.query("insert into public.checklist_template_items (organisation_id, template_id, position, label) values ($1,$2,1,'Offer a choice of breakfast')", [org, t2]);
    const t3 = (await one<{ id: string }>(tx, "insert into public.checklist_templates (organisation_id, name, participant_id) values ($1,'Quinn''s routine',$2) returning id", [org, otherPat])).id;
    await tx.query("insert into public.checklist_template_items (organisation_id, template_id, position, label) values ($1,$2,1,'Feed the cat')", [org, t3]);
    const t4 = (await one<{ id: string }>(tx, "insert into public.checklist_templates (organisation_id, name, support_type_id) values ($1,'Vehicle check',$2) returning id", [org, transport])).id;
    await tx.query("insert into public.checklist_template_items (organisation_id, template_id, position, label) values ($1,$2,1,'Check tyres')", [org, t4]);
  });

  shift = (await one<{ id: string }>(db,
    "insert into public.shifts (organisation_id, title, category, support_type_id, status, starts_at, ends_at) values ($1,'Morning','personal_care',$2,'open', now() - interval '5 minutes', now() + interval '2 hours') returning id",
    [org, personalCare])).id;
  await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, shift, pat]);
  assignment = (await one<{ id: string }>(db, "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted') returning id", [org, shift, emp])).id;
  await db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'offered')", [org, shift, emp2]);
}, 60_000);

describe("checklist templates", () => {
  it("only administrators create templates; coordinators can read them; workers can't", async () => {
    await fails(coord, "insert into public.checklist_templates (organisation_id, name) values ($1,'X list')", [org], /row-level security/);
    expect(await rows(coord, "select 1 from public.checklist_templates where organisation_id = $1", [org])).toHaveLength(4);
    expect(await rows(worker, "select 1 from public.checklist_templates")).toHaveLength(0);
    expect(await rows(adminB, "select 1 from public.checklist_templates")).toHaveLength(0);
  });
});

describe("starting a shift's checklists", () => {
  it("copies only templates for the shift's support type and its participants", async () => {
    await asUser(db, worker, (tx) => tx.query("select public.start_shift_checklists($1)", [shift]));
    const lists = await rows<{ name: string }>(worker, "select name from public.shift_checklists where shift_id = $1 order by name", [shift]);
    expect(lists.map((l) => l.name)).toEqual(["Pat's preferences", "Personal care routine"]);
    // Running it again adds nothing.
    const n = await asUser(db, worker, async (tx) => (await one<{ n: number }>(tx, "select public.start_shift_checklists($1) n", [shift])).n);
    expect(n).toBe(0);
  });

  it("is a snapshot: editing the template later doesn't change the shift's checklist", async () => {
    await asUser(db, admin, (tx) => tx.query("update public.checklist_template_items set label = 'Changed later' where label = 'Shower and dress'"));
    const labels = await rows<{ label: string }>(worker, "select i.label from public.shift_checklist_items i join public.shift_checklists c on c.id = i.shift_checklist_id where c.shift_id = $1", [shift]);
    expect(labels.map((l) => l.label)).toContain("Shower and dress");
    expect(labels.map((l) => l.label)).not.toContain("Changed later");
  });

  it("offered (unconfirmed) workers and other providers can't see or start it", async () => {
    expect(await rows(worker2, "select 1 from public.shift_checklists where shift_id = $1", [shift])).toHaveLength(0);
    expect(await rows(worker2, "select 1 from public.shift_checklist_items")).toHaveLength(0);
    await fails(worker2, "select public.start_shift_checklists($1)", [shift], /not found/);
    expect(await rows(adminB, "select 1 from public.shift_checklists")).toHaveLength(0);
  });
});

describe("responses", () => {
  const item = async (label: string) =>
    (await rows<{ id: string }>(coord, "select i.id from public.shift_checklist_items i join public.shift_checklists c on c.id = i.shift_checklist_id where c.shift_id = $1 and i.label = $2", [shift, label]))[0].id;

  it("workers must clock in first", async () => {
    await fails(worker, "select public.save_checklist_response($1,'completed')", [await item("Shower and dress")], /Clock in/);
  });

  it("anything not completed needs an explanation where the item requires it", async () => {
    await asUser(db, worker, (tx) => tx.query("select public.clock_in($1, gen_random_uuid(), null, null)", [assignment]));
    const shower = await item("Shower and dress");
    await fails(worker, "select public.save_checklist_response($1,'participant_declined')", [shower], /Explain why/);
    await asUser(db, worker, (tx) => tx.query("select public.save_checklist_response($1,'participant_declined','Wanted to shower tonight instead','In good spirits')", [shower]));
    // Items that don't require one accept a status on its own.
    const skin = await item("Note skin condition");
    await asUser(db, worker, (tx) => tx.query("select public.save_checklist_response($1,'not_completed')", [skin]));
    const r = (await rows<{ status: string; explanation: string; observation: string; responded_by: string; employee_id: string }>(coord,
      "select status, explanation, observation, responded_by, employee_id from public.checklist_responses where item_id = $1", [shower]))[0];
    expect(r).toEqual({ status: "participant_declined", explanation: "Wanted to shower tonight instead", observation: "In good spirits", responded_by: worker, employee_id: emp });
  });

  it("a task that needs a credential can't be marked completed without it", async () => {
    const meds = await item("Give morning medication");
    await fails(worker, "select public.save_checklist_response($1,'completed')", [meds], /needs a current medication credential/);
    await asUser(db, worker, (tx) => tx.query("select public.save_checklist_response($1,'unable_to_complete','Not medication trained; coordinator called')", [meds]));
    await asUser(db, admin, (tx) => tx.query("insert into public.employee_certifications (organisation_id, employee_id, kind, name, expires_on) values ($1,$2,'medication','Medication competency','2030-01-01')", [org, emp]));
    await asUser(db, worker, (tx) => tx.query("select public.save_checklist_response($1,'completed')", [meds]));
    expect((await rows<{ status: string }>(coord, "select status from public.checklist_responses where item_id = $1", [meds]))[0].status).toBe("completed");
  });

  it("other workers can't answer, and nobody can write responses directly", async () => {
    const shower = await item("Shower and dress");
    await fails(worker2, "select public.save_checklist_response($1,'completed')", [shower], /not found/);
    await fails(worker, "update public.checklist_responses set status = 'completed'", [], /permission denied/);
  });
});
