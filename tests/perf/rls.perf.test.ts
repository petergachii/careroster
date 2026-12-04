/**
 * RLS performance check on a large seeded dataset (PGlite, in-process).
 * Not part of `npm test` because seeding takes a while. Run with:
 *   npm run db:perf
 *
 * PGlite runs Postgres in WebAssembly, so absolute timings are slower than a
 * real Supabase instance. What matters here is that query time stays flat as
 * other tenants' data grows (index use, no per-row scans across the table).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "../db/harness";

const ORGS = 10;
const PARTICIPANTS = 300;
const EMPLOYEES = 150;
const SHIFTS = 5000; // per organisation, spread over ~6 months either side of now
const LIMIT_MS = 400;

let houseManager: string;
let db: Db;
let coord: string, worker: string, org: string;
const results: { query: string; role: string; ms: number; rows: number }[] = [];

async function measure(role: string, user: string, query: string, sql: string, params: unknown[] = []) {
  return asUser(db, user, async (tx) => {
    await tx.query(sql, params); // warm-up
    const t = performance.now();
    const r = await tx.query(sql, params);
    const ms = performance.now() - t;
    const plan = await tx.query<{ "QUERY PLAN": string }>(`explain ${sql}`, params);
    results.push({ query, role, ms: Math.round(ms), rows: r.rows.length });
    return { ms, plan: plan.rows.map((p) => p["QUERY PLAN"]).join("\n") };
  });
}

beforeAll(async () => {
  db = await createTestDb();
  const admins: string[] = [];
  for (let i = 0; i < ORGS; i++) admins.push(await createUser(db, `admin${i}@perf.test`));
  coord = await createUser(db, "coord@perf.test");
  worker = await createUser(db, "worker@perf.test");
  const orgs: string[] = [];
  for (let i = 0; i < ORGS; i++) {
    const r = await asUser(db, admins[i], (tx) =>
      tx.query<{ id: string }>("select public.create_organisation($1) as id", [orgPayload(`Provider ${i}`, String(10000000000 + i))]),
    );
    orgs.push(r.rows[0].id);
  }
  org = orgs[0];

  // Bulk seed as the superuser with triggers off (audit/notification triggers
  // would otherwise run once per row).
  await db.exec("set session_replication_role = replica");
  await db.query(
    "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) select $1, u, k::public.org_role, r.id from (values ($2::uuid, 'coordinator'), ($3::uuid, 'support_worker')) v(u, k) join public.roles r on r.organisation_id = $1 and r.system_key = v.k",
    [org, coord, worker],
  );
  await db.exec(`
    insert into public.participants (organisation_id, first_name, last_name, date_of_birth)
    select o.id, 'P' || g, 'Seed', date '1980-01-01' from public.organisations o, generate_series(1, ${PARTICIPANTS}) g;
    insert into public.employees (organisation_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry)
    select o.id, 'E' || g, 'Seed', 'cleared', date '2030-01-01' from public.organisations o, generate_series(1, ${EMPLOYEES}) g;
    insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at)
    select o.id, 'Shift ' || g, 'personal_care', 'accepted',
           now() - interval '180 days' + (g * interval '104 minutes'),
           now() - interval '180 days' + (g * interval '104 minutes') + interval '3 hours'
    from public.organisations o, generate_series(1, ${SHIFTS}) g;
    insert into public.shift_participants (organisation_id, shift_id, participant_id)
    select s.organisation_id, s.id,
           (select p.id from public.participants p where p.organisation_id = s.organisation_id
            order by p.id offset (abs(hashtext(s.id::text)) % ${PARTICIPANTS}) limit 1)
    from public.shifts s;
    insert into public.shift_assignments (organisation_id, shift_id, employee_id, status)
    select s.organisation_id, s.id,
           (select e.id from public.employees e where e.organisation_id = s.organisation_id
            order by e.id offset (abs(hashtext(s.id::text || 'e')) % ${EMPLOYEES}) limit 1), 'accepted'
    from public.shifts s;
  `);
  // Link one seeded employee in org 0 to the worker login.
  await db.query(
    "update public.employees set user_id = $2 where id = (select id from public.employees where organisation_id = $1 order by id limit 1)",
    [org, worker],
  );
  // A location-limited house manager: one house holding a tenth of org 0's shifts.
  houseManager = await createUser(db, "house@perf.test");
  await db.exec("set session_replication_role = origin;");
  const house = (await db.query<{ id: string }>(
    "insert into public.service_locations (organisation_id, name, kind) values ($1,'Perf House','sil_home') returning id", [org])).rows[0].id;
  await db.exec("set session_replication_role = replica;");
  await db.query("update public.shifts set service_location_id = $2 where organisation_id = $1 and abs(hashtext(id::text)) % 10 = 0", [org, house]);
  const m = (await db.query<{ id: string }>(
    "insert into public.organisation_memberships (organisation_id, user_id, role, role_id, scope_all) select $1, $2, 'coordinator', r.id, false from public.roles r where r.organisation_id = $1 and r.system_key = 'coordinator' returning id",
    [org, houseManager])).rows[0].id;
  await db.query("insert into public.membership_locations (organisation_id, membership_id, location_id) values ($1,$2,$3)", [org, m, house]);
  await db.exec("set session_replication_role = origin; analyze;");
}, 600_000);

describe.skipIf(!process.env.PERF)("RLS performance at scale", () => {
  it("coordinator: one week of roster", async () => {
    const { ms, plan } = await measure("coordinator", coord, "roster week",
      `select s.id, s.title, s.starts_at, sa.employee_id, sp.participant_id
       from public.shifts s
       left join public.shift_assignments sa on sa.shift_id = s.id
       left join public.shift_participants sp on sp.shift_id = s.id
       where s.organisation_id = $1 and s.starts_at >= now() and s.starts_at < now() + interval '7 days'`, [org]);
    expect(plan).toMatch(/Index/);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("coordinator: active participants count", async () => {
    const { ms } = await measure("coordinator", coord, "participant count",
      "select count(*) from public.participants where organisation_id = $1 and status = 'active'", [org]);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("coordinator: unfilled shifts in the next 14 days", async () => {
    const { ms } = await measure("coordinator", coord, "unfilled 14 days",
      "select id from public.shifts where organisation_id = $1 and status in ('open','offered','declined') and starts_at between now() and now() + interval '14 days'", [org]);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("worker: my shifts for the next 14 days", async () => {
    const { ms } = await measure("worker", worker, "my shifts",
      `select sa.id, s.title, s.starts_at from public.shift_assignments sa
       join public.shifts s on s.id = sa.shift_id
       where sa.employee_id = (select id from public.employees where user_id = auth.uid())
         and s.starts_at between now() and now() + interval '14 days'`);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("worker: participants list (row-level check per participant)", async () => {
    const { ms } = await measure("worker", worker, "participants visible",
      "select id, first_name from public.participants where organisation_id = $1", [org]);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("location-limited manager: one week of roster for their house", async () => {
    const { ms } = await measure("house manager", houseManager, "roster week (1 house)",
      `select s.id, s.title, s.starts_at, sa.employee_id, sp.participant_id
       from public.shifts s
       left join public.shift_assignments sa on sa.shift_id = s.id
       left join public.shift_participants sp on sp.shift_id = s.id
       where s.organisation_id = $1 and s.starts_at >= now() and s.starts_at < now() + interval '7 days'`, [org]);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("worker: unfiltered shift read only returns their own shifts", async () => {
    const { ms } = await measure("worker", worker, "shifts (no filter)", "select id from public.shifts");
    const own = results.at(-1)!.rows;
    const expected = await db.query<{ n: number }>(
      "select count(*)::int n from public.shift_assignments sa join public.employees e on e.id = sa.employee_id where e.user_id = $1",
      [worker],
    );
    expect(own).toBe(expected.rows[0].n);
    expect(ms).toBeLessThan(LIMIT_MS); // was ~1.8s before migration 0011
  });

  it("prints a summary", () => {
    console.table(results);
    expect(results.length).toBeGreaterThan(0);
  });
});
