/**
 * Database security tests: tenant isolation, role permissions, conflict
 * detection and audit/notification side-effects. These run the REAL
 * migrations in an in-process Postgres and act as real signed-in users,
 * so they exercise the same RLS policies Supabase enforces in production.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
const u = {} as Record<"adminA" | "coordA" | "workerA" | "worker2A" | "adminB", string>;
const id = {} as Record<
  "orgA" | "orgB" | "empW1" | "empW2" | "p1" | "p2" | "shift1" | "shiftOverlap" | "shiftLate" | "shiftB",
  string
>;

// Next Monday at a local Melbourne time, as timestamptz (computed by Postgres).
const nextMon = (hhmm: string) =>
  `((date_trunc('week', now() at time zone 'Australia/Melbourne') + interval '7 days' + time '${hhmm}') at time zone 'Australia/Melbourne')`;

async function one<T = Record<string, unknown>>(tx: Db, sql: string, params: unknown[] = []) {
  const r = await tx.query<T>(sql, params);
  return r.rows[0];
}

async function newShift(tx: Db, org: string, title: string, start: string, end: string, participant: string) {
  const s = await one<{ id: string }>(
    tx,
    `insert into public.shifts (organisation_id, title, category, status, starts_at, ends_at)
     values ($1, $2, 'community_access', 'open', ${nextMon(start)}, ${nextMon(end)}) returning id`,
    [org, title],
  );
  await tx.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [
    org,
    s.id,
    participant,
  ]);
  return s.id;
}

beforeAll(async () => {
  db = await createTestDb();
  u.adminA = await createUser(db, "admin@a.test", "Alice Admin");
  u.coordA = await createUser(db, "coord@a.test", "Cara Coordinator");
  u.workerA = await createUser(db, "worker@a.test", "Wes Worker");
  u.worker2A = await createUser(db, "worker2@a.test", "Wren Worker");
  u.adminB = await createUser(db, "admin@b.test", "Bob Admin");

  // Onboarding goes through the RPC, as the app does.
  id.orgA = await asUser(db, u.adminA, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider A", "11111111111")])).id,
  );
  id.orgB = await asUser(db, u.adminB, async (tx) =>
    (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Provider B", "22222222222")])).id,
  );

  // Provider A admin sets up staff, a participant and availability.
  await asUser(db, u.adminA, async (tx) => {
    for (const [uid, role] of [
      [u.coordA, "coordinator"],
      [u.workerA, "support_worker"],
      [u.worker2A, "support_worker"],
    ]) {
      await tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,$3)", [
        id.orgA,
        uid,
        role,
      ]);
    }
    const emp = async (uid: string, first: string) =>
      (
        await one<{ id: string }>(
          tx,
          `insert into public.employees (organisation_id, user_id, first_name, last_name, ndis_screening_status, ndis_screening_expiry)
           values ($1,$2,$3,'Test','cleared', current_date + 365) returning id`,
          [id.orgA, uid, first],
        )
      ).id;
    id.empW1 = await emp(u.workerA, "Wes");
    id.empW2 = await emp(u.worker2A, "Wren");

    id.p1 = (
      await one<{ id: string }>(
        tx,
        `insert into public.participants (organisation_id, first_name, last_name, date_of_birth, ndis_number)
         values ($1,'Pat','Participant','1990-01-01','430000001') returning id`,
        [id.orgA],
      )
    ).id;
    await tx.query(
      `insert into public.participant_sensitive_info (organisation_id, participant_id, risk_information)
       values ($1,$2,'Seizure management plan applies')`,
      [id.orgA, id.p1],
    );
    // Wes: Monday 09:00–17:00 local time.
    await tx.query(
      "insert into public.employee_availability (organisation_id, employee_id, day_of_week, start_time, end_time) values ($1,$2,1,'09:00','17:00')",
      [id.orgA, id.empW1],
    );
  });

  // Coordinator builds the roster.
  await asUser(db, u.coordA, async (tx) => {
    id.shift1 = await newShift(tx, id.orgA, "Community access", "10:00", "12:00", id.p1);
    id.shiftOverlap = await newShift(tx, id.orgA, "Shopping trip", "11:00", "13:00", id.p1);
    id.shiftLate = await newShift(tx, id.orgA, "Evening support", "16:00", "18:00", id.p1);
    await tx.query("insert into public.shift_internal_notes (organisation_id, shift_id, notes) values ($1,$2,'Coordinator-only note')", [
      id.orgA,
      id.shift1,
    ]);
  });

  // Provider B has its own participant and shift.
  await asUser(db, u.adminB, async (tx) => {
    id.p2 = (
      await one<{ id: string }>(
        tx,
        "insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'Other','Person','1985-05-05') returning id",
        [id.orgB],
      )
    ).id;
    id.shiftB = await newShift(tx, id.orgB, "B shift", "10:00", "12:00", id.p2);
  });
}, 60_000);

describe("tenant isolation", () => {
  it("signed-out users can read nothing", async () => {
    await expect(asAnon(db, (tx) => tx.query("select * from public.participants"))).rejects.toThrow(/permission denied/);
    await expect(asAnon(db, (tx) => tx.query("select * from public.organisations"))).rejects.toThrow(/permission denied/);
    await expect(
      asAnon(db, (tx) => tx.query("select public.create_organisation($1)", [orgPayload("X", "33333333333")])),
    ).rejects.toThrow(/permission denied/);
  });

  it("Provider B sees none of Provider A's records", async () => {
    await asUser(db, u.adminB, async (tx) => {
      for (const table of [
        "organisations",
        "participants",
        "participant_sensitive_info",
        "employees",
        "shifts",
        "shift_assignments",
        "shift_internal_notes",
        "audit_logs",
        "organisation_memberships",
      ]) {
        const col = table === "organisations" ? "id" : "organisation_id";
        const r = await one<{ n: number }>(tx, `select count(*)::int as n from public.${table} where ${col} = $1`, [id.orgA]);
        expect(r.n, `${table} leaked across tenants`).toBe(0);
      }
      // Looking up by primary key doesn't help either.
      expect((await tx.query("select * from public.participants where id = $1", [id.p1])).rows).toHaveLength(0);
      // Profiles of Provider A staff are not visible.
      expect((await tx.query("select * from public.user_profiles where id = $1", [u.workerA])).rows).toHaveLength(0);
    });
  });

  it("Provider B cannot write into Provider A", async () => {
    await expect(
      asUser(db, u.adminB, (tx) =>
        tx.query("insert into public.participants (organisation_id, first_name, last_name, date_of_birth) values ($1,'X','Y','2000-01-01')", [
          id.orgA,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);

    const upd = await asUser(db, u.adminB, (tx) =>
      tx.query("update public.participants set first_name = 'Hacked' where id = $1", [id.p1]),
    );
    expect(upd.affectedRows).toBe(0);

    await expect(
      asUser(db, u.adminB, (tx) =>
        tx.query("insert into public.organisation_memberships (organisation_id, user_id, role) values ($1,$2,'administrator')", [
          id.orgA,
          u.adminB,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);

    await expect(
      asUser(db, u.adminB, (tx) => tx.query("select public.assign_worker($1,$2,'assign')", [id.shift1, id.empW1])),
    ).rejects.toThrow(/Shift not found/);
  });

  it("the schema itself refuses cross-tenant links, even for privileged code", async () => {
    // Runs as the database owner (bypasses RLS) to prove the composite foreign keys hold.
    await expect(
      db.query("insert into public.shift_participants (organisation_id, shift_id, participant_id) values ($1,$2,$3)", [
        id.orgA,
        id.shift1,
        id.p2,
      ]),
    ).rejects.toThrow(/foreign key/);
    await expect(
      db.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'assigned')", [
        id.orgB,
        id.shiftB,
        id.empW1,
      ]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("role permissions", () => {
  it("coordinators manage shifts but cannot create employees or read audit logs", async () => {
    await expect(
      asUser(db, u.coordA, (tx) =>
        tx.query("insert into public.employees (organisation_id, first_name, last_name) values ($1,'No','Way')", [id.orgA]),
      ),
    ).rejects.toThrow(/row-level security/);
    const audit = await asUser(db, u.coordA, (tx) => tx.query("select * from public.audit_logs"));
    expect(audit.rows).toHaveLength(0);
  });

  it("support workers cannot see shifts, participants or notes they are not allocated to", async () => {
    await asUser(db, u.workerA, async (tx) => {
      expect((await tx.query("select * from public.shifts")).rows).toHaveLength(0);
      expect((await tx.query("select * from public.participants")).rows).toHaveLength(0);
      expect((await tx.query("select * from public.employees where id <> $1", [id.empW1])).rows).toHaveLength(0);
    });
  });

  it("support workers cannot allocate themselves", async () => {
    await expect(
      asUser(db, u.workerA, (tx) =>
        tx.query("insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'accepted')", [
          id.orgA,
          id.shift1,
          id.empW1,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asUser(db, u.workerA, (tx) => tx.query("select public.assign_worker($1,$2,'assign')", [id.shift1, id.empW1])),
    ).rejects.toThrow(/Shift not found/);
  });

  it("nobody can edit an assignment directly to skip conflict checks", async () => {
    // Seed an assignment as the database owner, then try to change it as a coordinator.
    await db.query(
      "insert into public.shift_assignments (organisation_id, shift_id, employee_id, status) values ($1,$2,$3,'declined')",
      [id.orgA, id.shiftLate, id.empW2],
    );
    const upd = await asUser(db, u.coordA, (tx) =>
      tx.query("update public.shift_assignments set status = 'assigned', employee_id = $2 where shift_id = $1", [
        id.shiftLate,
        id.empW1,
      ]),
    );
    expect(upd.affectedRows).toBe(0);
    const row = await one<{ status: string }>(db, "select status from public.shift_assignments where shift_id = $1", [id.shiftLate]);
    expect(row.status).toBe("declined");
    await db.query("delete from public.shift_assignments where shift_id = $1", [id.shiftLate]);
    await db.query("update public.shifts set status = 'open' where id = $1", [id.shiftLate]);
  });

  it("an organisation always keeps an administrator", async () => {
    await expect(
      asUser(db, u.adminA, (tx) =>
        tx.query("update public.organisation_memberships set role = 'coordinator' where user_id = $1 and organisation_id = $2", [
          u.adminA,
          id.orgA,
        ]),
      ),
    ).rejects.toThrow(/at least one active administrator/);
  });

  it("workers cannot approve their own leave", async () => {
    const row = await asUser(db, u.workerA, (tx) =>
      one<{ status: string }>(
        tx,
        `insert into public.employee_unavailability (organisation_id, employee_id, kind, starts_at, ends_at, status)
         values ($1,$2,'leave', now() + interval '60 days', now() + interval '61 days', 'approved') returning status`,
        [id.orgA, id.empW1],
      ),
    );
    expect(row.status).toBe("pending");
  });
});

describe("allocation, conflicts and participant access", () => {
  it("offering a shift notifies the worker and reveals basic (not sensitive) participant info", async () => {
    await asUser(db, u.coordA, (tx) => tx.query("select public.assign_worker($1,$2,'offer')", [id.shift1, id.empW1]));

    await asUser(db, u.workerA, async (tx) => {
      const shifts = await tx.query<{ id: string; status: string }>("select id, status from public.shifts");
      expect(shifts.rows.map((r) => r.id)).toEqual([id.shift1]);
      expect(shifts.rows[0].status).toBe("offered");
      expect((await tx.query("select * from public.participants")).rows).toHaveLength(1);
      expect((await tx.query("select * from public.participant_sensitive_info")).rows).toHaveLength(0);
      expect((await tx.query("select * from public.shift_internal_notes")).rows).toHaveLength(0);
      const n = await tx.query<{ type: string }>("select type from public.notifications");
      expect(n.rows.map((r) => r.type)).toEqual(["shift_offered"]);
    });
  });

  it("another worker cannot answer someone else's offer", async () => {
    const a = await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1", [id.shift1]);
    await expect(
      asUser(db, u.worker2A, (tx) => tx.query("select public.respond_to_shift_offer($1, true)", [a.id])),
    ).rejects.toThrow(/not found/);
  });

  it("accepting unlocks sensitive info and notifies the coordinator", async () => {
    const a = await one<{ id: string }>(db, "select id from public.shift_assignments where shift_id = $1", [id.shift1]);
    await asUser(db, u.workerA, (tx) => tx.query("select public.respond_to_shift_offer($1, true)", [a.id]));

    await asUser(db, u.workerA, async (tx) => {
      const s = await tx.query<{ risk_information: string }>("select risk_information from public.participant_sensitive_info");
      expect(s.rows[0].risk_information).toMatch(/Seizure/);
    });
    await asUser(db, u.coordA, async (tx) => {
      const n = await tx.query<{ type: string }>("select type from public.notifications");
      expect(n.rows.map((r) => r.type)).toContain("shift_accepted");
      const shift = await one<{ status: string }>(tx, "select status from public.shifts where id = $1", [id.shift1]);
      expect(shift.status).toBe("accepted");
    });
    // Provider B's admin sees none of these notifications.
    expect((await asUser(db, u.adminB, (tx) => tx.query("select * from public.notifications"))).rows).toHaveLength(0);
  });

  it("detects overlapping shifts and different participants at the same time", async () => {
    const conflicts = await asUser(db, u.coordA, (tx) =>
      one<{ c: { code: string }[] }>(tx, "select public.get_shift_conflicts($1,$2) as c", [id.shiftOverlap, id.empW1]),
    );
    expect(conflicts.c.map((c) => c.code)).toContain("overlapping_shift");
  });

  it("checks availability in the organisation's local time zone", async () => {
    await asUser(db, u.coordA, async (tx) => {
      const ok = await one<{ c: { code: string }[] }>(tx, "select public.get_shift_conflicts($1,$2) as c", [id.shift1, id.empW1]);
      expect(ok.c.map((c) => c.code)).not.toContain("outside_availability");
      const late = await one<{ c: { code: string }[] }>(tx, "select public.get_shift_conflicts($1,$2) as c", [id.shiftLate, id.empW1]);
      expect(late.c.map((c) => c.code)).toContain("outside_availability");
      const noAvail = await one<{ c: { code: string }[] }>(tx, "select public.get_shift_conflicts($1,$2) as c", [id.shiftLate, id.empW2]);
      expect(noAvail.c.map((c) => c.code)).toContain("no_availability");
    });
  });

  it("blocks conflicting allocations; only administrators can override, and the reason is audited", async () => {
    await expect(
      asUser(db, u.coordA, (tx) => tx.query("select public.assign_worker($1,$2,'assign')", [id.shiftOverlap, id.empW1])),
    ).rejects.toThrow(/SCHEDULING_CONFLICT/);
    await expect(
      asUser(db, u.coordA, (tx) =>
        tx.query("select public.assign_worker($1,$2,'assign',$3)", [id.shiftOverlap, id.empW1, "Coordinator wants it"]),
      ),
    ).rejects.toThrow(/OVERRIDE_NOT_PERMITTED/);

    await asUser(db, u.adminA, (tx) =>
      tx.query("select public.assign_worker($1,$2,'assign',$3)", [id.shiftOverlap, id.empW1, "Participant requested continuity of support"]),
    );
    const a = await one<{ override_reason: string; conflicts: unknown[] }>(
      db,
      "select override_reason, conflicts from public.shift_assignments where shift_id = $1",
      [id.shiftOverlap],
    );
    expect(a.override_reason).toMatch(/continuity/);
    expect(a.conflicts.length).toBeGreaterThan(0);

    const log = await asUser(db, u.adminA, (tx) =>
      one<{ reason: string }>(
        tx,
        "select reason from public.audit_logs where entity_type = 'shift_assignments' and action = 'insert' and reason is not null",
      ),
    );
    expect(log.reason).toMatch(/Conflict override: Participant requested continuity/);
  });

  it("cancelling a shift notifies allocated workers", async () => {
    await asUser(db, u.coordA, (tx) => tx.query("select public.cancel_shift($1, 'Participant unwell')", [id.shiftOverlap]));
    await asUser(db, u.workerA, async (tx) => {
      const n = await tx.query<{ type: string }>("select type from public.notifications where entity_id = $1", [id.shiftOverlap]);
      expect(n.rows.map((r) => r.type)).toContain("shift_cancelled");
    });
  });

  it("does not copy sensitive participant data into the audit log", async () => {
    await asUser(db, u.adminA, (tx) =>
      tx.query("update public.participant_sensitive_info set risk_information = 'Updated plan' where participant_id = $1", [id.p1]),
    );
    const rows = await asUser(db, u.adminA, (tx) =>
      tx.query<{ changes: unknown }>("select changes from public.audit_logs where entity_type = 'participant_sensitive_info'"),
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows.rows)).not.toMatch(/Seizure|Updated plan/);
  });
});
