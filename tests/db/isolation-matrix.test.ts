/**
 * Three-organisation isolation matrix (1.2.1, Release B).
 *
 * ABC, Sunshine and Helping Hands each get the same records. Then, for EVERY
 * public table that has an organisation_id column (found from the schema, so
 * new tables are covered automatically), each organisation's administrator,
 * who holds every permission in their own organisation, must:
 *   - read 0 rows belonging to the other two organisations;
 *   - change 0 rows of theirs (update or delete: refused or no effect);
 * and the same holds for file storage and for functions given another
 * organisation's IDs. A support worker is checked the same way.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

type Org = { name: string; id: string; admin: string; worker: string; ids: Record<string, string> };
let db: Db;
const orgs: Org[] = [];
let tables: string[] = [];

const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];
const id = async (sql: string, p: unknown[]) => (await one<{ id: string }>(db, sql + " returning id", p)).id;

async function seed(o: Org) {
  const org = o.id;
  const loc = await id("insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home')", [org, `${o.name} House`]);
  const emp = await id("insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status) values ($1,$2,'Wes','W','cleared')", [org, o.worker]);
  await db.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'support_worker')", [org, o.worker]);
  const par = await id("insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Pat',$2,'1990-01-01')", [org, o.name]);
  let support = (await one<{ id: string }>(db, "select id from public.support_types where organisation_id = $1 limit 1", [org]))?.id;
  if (!support) support = await id("insert into public.support_types (organisation_id, name) values ($1,'SIL')", [org]);
  const shift = await id(
    "insert into public.shifts (organisation_id, title, category, support_type_id, status, starts_at, ends_at, service_location_id) values ($1,'Morning','personal_care',$2,'open', now() + interval '2 days', now() + interval '2 days 4 hours', $3)",
    [org, support, loc],
  );
  const assignment = await id("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'assigned')", [org, shift, emp]);
  await db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [org, shift, par]);
  await db.query("insert into public.shift_internal_notes (organisation_id, shift_id, notes) values ($1,$2,'Coordinator-only note')", [org, shift]);
  await db.query("insert into public.shift_events (organisation_id, shift_id, event) values ($1,$2,'completed')", [org, shift]);
  await db.query("insert into public.participant_alerts (organisation_id, participant_id, severity, title) values ($1,$2,'critical','Allergy')", [org, par]);
  await db.query("insert into public.participant_goals (organisation_id, participant_id, goal) values ($1,$2,'Cook a meal')", [org, par]);
  await db.query("insert into public.participant_sensitive_info (organisation_id, participant_id) values ($1,$2)", [org, par]);
  await db.query("insert into public.participant_locations (organisation_id, participant_id, location_id) values ($1,$2,$3)", [org, par, loc]);
  await db.query("insert into public.participant_preferred_workers (organisation_id, participant_id, employee_id) values ($1,$2,$3)", [org, par, emp]);
  await db.query("insert into public.employee_locations (organisation_id, employee_id, location_id) values ($1,$2,$3)", [org, emp, loc]);
  await db.query("insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) values ($1,$2,1,'09:00','17:00')", [org, emp]);
  await db.query("insert into public.employee_unavailability (organisation_id, employee_id, kind, status, starts_at, ends_at) values ($1,$2,'leave','approved','2030-10-07 13:00Z','2030-10-08 13:00Z')", [org, emp]);
  await db.query("insert into public.employee_certifications (organisation_id, employee_id, kind, name, expires_on) values ($1,$2,'first_aid','First aid','2030-01-01')", [org, emp]);
  await db.query("insert into public.support_type_requirements (organisation_id, support_type_id, kind) values ($1,$2,'first_aid')", [org, support]);
  const tpl = await id("insert into public.checklist_templates (organisation_id, name, support_type_id) values ($1,'Routine',$2)", [org, support]);
  await db.query("insert into public.checklist_template_items (organisation_id, template_id, position, label) values ($1,$2,1,'Breakfast')", [org, tpl]);
  const cat = (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 limit 1", [org])).id;
  const path = `${org}/${emp}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf`;
  await db.query("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('employee-documents', $1, $2, '{\"size\": 10, \"mimetype\": \"application/pdf\"}')", [path, o.worker]);
  const doc = await id(
    "insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type, size_bytes, status) values ($1,$2,$3,$4,'card.pdf','application/pdf',10,'approved')",
    [org, emp, cat, path],
  );
  await db.query("select private.notify($1, $2, 'shift_assigned', 'Assigned', null, 'shift', $3)", [org, o.worker, shift]).catch(() => undefined);
  o.ids = { loc, emp, par, shift, assignment, doc, support, path };
}

beforeAll(async () => {
  db = await createTestDb();
  const defs = [
    ["ABC Care", "51824753556"],
    ["Sunshine Support", "53004085616"],
    ["Helping Hands", "33102417032"],
  ];
  for (const [name, abn] of defs) {
    const slug = name.split(" ")[0].toLowerCase();
    const admin = await createUser(db, `admin@${slug}.test`);
    const worker = await createUser(db, `worker@${slug}.test`);
    const orgId = await asUser(db, admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload(name, abn)])).id);
    orgs.push({ name, id: orgId, admin, worker, ids: {} });
  }
  for (const o of orgs) await seed(o);
  tables = (
    await db.query<{ t: string }>(
      "select c.table_name t from information_schema.columns c join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema where c.table_schema = 'public' and c.column_name = 'organisation_id' and t.table_type = 'BASE TABLE' order by 1",
    )
  ).rows.map((r) => r.t);
}, 180_000);

describe("three-organisation isolation", () => {
  it("covers every organisation-owned table, with real rows in each organisation for the core ones", async () => {
    const populated: string[] = [];
    for (const t of tables) {
      const r = await one<{ n: number }>(db, `select count(distinct organisation_id)::int n from public.${t}`);
      if (r.n === 3) populated.push(t);
    }
    console.log(`isolation matrix: ${tables.length} tables with organisation_id, ${populated.length} seeded in all three organisations`);
    for (const core of ["employees", "participants", "shifts", "shift_assignments", "employee_documents", "service_locations", "roles", "role_permissions",
      "organisation_memberships", "participant_sensitive_info", "audit_logs", "document_categories", "notifications", "shift_internal_notes"]) {
      expect(populated, core).toContain(core);
    }
    expect(tables.length).toBeGreaterThanOrEqual(40);
  });

  for (const who of ["admin", "worker"] as const) {
    it(`each organisation's ${who} reads no other organisation's rows in any table`, async () => {
      const leaks: string[] = [];
      for (const o of orgs) {
        const others = orgs.filter((x) => x !== o).map((x) => x.id);
        for (const t of tables) {
          const r = await asUser(db, o[who], (tx) => one<{ n: number }>(tx, `select count(*)::int n from public.${t} where organisation_id = any($1::uuid[])`, [others])).catch(() => ({ n: 0 }));
          if (r.n > 0) leaks.push(`${o.name} ${who} sees ${r.n} rows of ${t}`);
        }
        const orgRows = await asUser(db, o[who], (tx) => one<{ n: number }>(tx, "select count(*)::int n from public.organisations where id = any($1::uuid[])", [others]));
        if (orgRows.n > 0) leaks.push(`${o.name} ${who} sees other organisations`);
      }
      expect(leaks).toEqual([]);
    });
  }

  it("no administrator can change or delete another organisation's rows, even by ID", async () => {
    const changed: string[] = [];
    for (const o of orgs) {
      const others = orgs.filter((x) => x !== o).map((x) => x.id);
      for (const t of tables) {
        for (const sql of [
          `with x as (update public.${t} set organisation_id = organisation_id where organisation_id = any($1::uuid[]) returning 1) select count(*)::int n from x`,
          `with x as (delete from public.${t} where organisation_id = any($1::uuid[]) returning 1) select count(*)::int n from x`,
        ]) {
          const n = await asUser(db, o.admin, async (tx) => (await one<{ n: number }>(tx, sql, [others])).n).catch(() => 0);
          if (n > 0) changed.push(`${o.name} changed ${n} rows of ${t}`);
        }
      }
    }
    expect(changed).toEqual([]);
    // Nothing actually changed.
    for (const o of orgs) expect((await one<{ n: number }>(db, "select count(*)::int n from public.shifts where organisation_id = $1", [o.id])).n).toBe(1);
  });

  it("no one can move their own records into another organisation", async () => {
    const [abc, sun] = orgs;
    await expect(asUser(db, abc.admin, (tx) => tx.query("update public.employees set organisation_id = $1 where id = $2", [sun.id, abc.ids.emp]))).rejects.toThrow();
    await expect(asUser(db, abc.admin, (tx) => tx.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'assigned')", [abc.id, sun.ids.shift, abc.ids.emp]))).rejects.toThrow();
  });

  it("files in another organisation's folder can't be listed, read or removed", async () => {
    for (const o of orgs) {
      const others = orgs.filter((x) => x !== o);
      for (const who of [o.admin, o.worker]) {
        const n = await asUser(db, who, (tx) => one<{ n: number }>(tx, "select count(*)::int n from storage.objects where bucket_id = 'employee-documents' and name = any($1)", [others.map((x) => x.ids.path)]));
        expect(n.n).toBe(0);
        const del = await asUser(db, who, async (tx) => (await one<{ n: number }>(tx, "with x as (delete from storage.objects where name = any($1) returning 1) select count(*)::int n from x", [others.map((x) => x.ids.path)])).n).catch(() => 0);
        expect(del).toBe(0);
      }
    }
  });

  it("functions refuse another organisation's IDs", async () => {
    const [abc, sun, hh] = orgs;
    const probes: [string, unknown[]][] = [
      ["select public.get_shift_conflicts($1, $2)", [sun.ids.shift, sun.ids.emp]],
      ["select * from public.house_coverage($1, current_date, 7)", [hh.ids.loc]],
      ["select * from public.document_compliance($1)", [sun.id]],
      ["select * from public.list_members($1)", [hh.id]],
      ["select * from public.suggest_workers($1)", [sun.ids.shift]],
      ["select public.assign_worker($1, $2, 'assign', null)", [sun.ids.shift, abc.ids.emp]],
      ["select public.cancel_shift($1, 'Testing cross-organisation access')", [hh.ids.shift]],
      ["select public.review_employee_document($1, 'approve', null)", [sun.ids.doc]],
      ["select * from public.organisation_support_sessions($1)", [sun.id]],
    ];
    const leaks: string[] = [];
    for (const [sql, args] of probes) {
      const rows = await asUser(db, abc.admin, async (tx) => (await tx.query(sql, args)).rows).catch(() => null);
      const meaningful = rows && rows.some((r) => Object.values(r as Record<string, unknown>).some((v) => v !== null && !(Array.isArray(v) && v.length === 0)));
      if (meaningful) leaks.push(`${sql} returned data`);
    }
    expect(leaks).toEqual([]);
    expect((await one<{ s: string }>(db, "select status::text s from public.shifts where id = $1", [hh.ids.shift])).s).not.toBe("cancelled");
  });
});
