import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { fromLocal, toLocalParts } from "@/lib/tz";
import type { Conflict } from "@/lib/actions";

/** Start/end instants of "today" and the next N days, in the organisation's time zone. */
export function localDay(tz: string, offsetDays = 0, now = new Date()) {
  const today = toLocalParts(now, tz).date;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  const date = d.toISOString().slice(0, 10);
  const next = new Date(d);
  next.setUTCDate(next.getUTCDate() + 1);
  return {
    date,
    dow: d.getUTCDay(),
    start: fromLocal(`${date}T00:00:00`, tz),
    end: fromLocal(`${next.toISOString().slice(0, 10)}T00:00:00`, tz),
  };
}

export type ShiftSummary = {
  id: string;
  title: string;
  category: string;
  status: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  participants: string[];
  workers: string[];
  filled: number;
  required: number;
  updatedAt: string;
  cancelledReason: string | null;
};

const SHIFT_SELECT =
  "id, title, category, status, starts_at, ends_at, location_name, suburb, required_workers, updated_at, cancelled_reason, cancelled_at, " +
  "shift_participants(participants(first_name, last_name, preferred_name)), shift_assignments(status, employees(first_name, last_name))";

type Raw = {
  id: string;
  title: string;
  category: string;
  status: string;
  starts_at: string;
  ends_at: string;
  location_name: string | null;
  suburb: string | null;
  required_workers: number;
  updated_at: string;
  cancelled_reason: string | null;
  shift_participants: { participants: { first_name: string; last_name: string; preferred_name: string | null } | null }[];
  shift_assignments: { status: string; employees: { first_name: string; last_name: string } | null }[];
};

function summarise(s: Raw): ShiftSummary {
  const live = s.shift_assignments.filter((a) => ["offered", "assigned", "accepted"].includes(a.status));
  return {
    id: s.id,
    title: s.title,
    category: s.category,
    status: s.status,
    startsAt: s.starts_at,
    endsAt: s.ends_at,
    location: s.location_name ?? s.suburb,
    participants: s.shift_participants.filter((p) => p.participants).map((p) => fullName(p.participants!)),
    workers: live.filter((a) => a.employees).map((a) => `${a.employees!.first_name} ${a.employees!.last_name}${a.status === "offered" ? " (offered)" : ""}`),
    filled: s.shift_assignments.filter((a) => ["assigned", "accepted"].includes(a.status)).length,
    required: s.required_workers,
    updatedAt: s.updated_at,
    cancelledReason: s.cancelled_reason,
  };
}

type ShiftQuery = {
  from?: Date;
  to?: Date;
  statuses?: string[];
  excludeStatuses?: string[];
  cancelledSince?: Date;
  orderBy?: "starts_at" | "updated_at";
  ascending?: boolean;
  limit?: number;
};

export async function loadShifts(orgId: string, q: ShiftQuery): Promise<ShiftSummary[]> {
  const supabase = await createClient();
  let query = supabase
    .from("shifts")
    .select(SHIFT_SELECT)
    .eq("organisation_id", orgId)
    .order(q.orderBy ?? "starts_at", { ascending: q.ascending ?? true })
    .limit(q.limit ?? 200);
  if (q.from) query = query.gt("ends_at", q.from.toISOString());
  if (q.to) query = query.lt("starts_at", q.to.toISOString());
  if (q.statuses) query = query.in("status", q.statuses);
  if (q.excludeStatuses) query = query.not("status", "in", `(${q.excludeStatuses.join(",")})`);
  if (q.cancelledSince) query = query.gte("cancelled_at", q.cancelledSince.toISOString());
  const { data } = await query;
  return ((data ?? []) as unknown as Raw[]).map(summarise);
}

export async function countActive(orgId: string) {
  const supabase = await createClient();
  const [p, e] = await Promise.all([
    supabase.from("participants").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("status", "active").is("archived_at", null),
    supabase.from("employees").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("status", "active"),
  ]);
  return { participants: p.count ?? 0, employees: e.count ?? 0 };
}

export type WorkforceToday = {
  total: number;
  available: { id: string; name: string; hours: string; rostered: boolean }[];
  away: { id: string; name: string; kind: string }[];
  noAvailability: number;
};

/** Who can work today: weekly availability for today, minus approved leave/unavailability. */
export async function workforceToday(orgId: string, tz: string, todaysShifts: ShiftSummary[]): Promise<WorkforceToday> {
  const supabase = await createClient();
  const day = localDay(tz);
  const [{ data: emps }, { data: windows }, { data: away }, { data: allocated }] = await Promise.all([
    supabase.from("employees").select("id, first_name, last_name").eq("organisation_id", orgId).eq("status", "active").order("first_name"),
    supabase.from("employee_availability").select("employee_id, day_of_week, start_time, end_time").eq("organisation_id", orgId),
    supabase
      .from("employee_unavailability")
      .select("employee_id, kind")
      .eq("organisation_id", orgId)
      .eq("status", "approved")
      .lt("starts_at", day.end.toISOString())
      .gt("ends_at", day.start.toISOString()),
    todaysShifts.length
      ? supabase.from("shift_assignments").select("employee_id").in("shift_id", todaysShifts.map((s) => s.id)).in("status", ["assigned", "accepted"])
      : Promise.resolve({ data: [] }),
  ]);
  const awayIds = new Map((away ?? []).map((a) => [a.employee_id, a.kind]));
  const rostered = new Set((allocated ?? []).map((a: { employee_id: string }) => a.employee_id));
  const withAny = new Set((windows ?? []).map((w) => w.employee_id));
  const result: WorkforceToday = { total: emps?.length ?? 0, available: [], away: [], noAvailability: 0 };
  for (const e of emps ?? []) {
    const name = `${e.first_name} ${e.last_name}`;
    if (awayIds.has(e.id)) {
      result.away.push({ id: e.id, name, kind: awayIds.get(e.id)! });
      continue;
    }
    if (!withAny.has(e.id)) {
      result.noAvailability++;
      continue;
    }
    const today = (windows ?? []).filter((w) => w.employee_id === e.id && w.day_of_week === day.dow);
    if (today.length) {
      result.available.push({
        id: e.id,
        name,
        hours: today.map((w) => `${w.start_time.slice(0, 5)}–${w.end_time.slice(0, 5) === "00:00" ? "24:00" : w.end_time.slice(0, 5)}`).join(", "),
        rostered: rostered.has(e.id),
      });
    }
  }
  return result;
}

export type ConflictRow = { shift_id: string; title: string; starts_at: string; employee_name: string; conflicts: Conflict[] };

export async function upcomingConflicts(orgId: string): Promise<ConflictRow[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("upcoming_conflicts", { p_org: orgId, p_days: 14 });
  return (data ?? []) as ConflictRow[];
}

export type Activity = { id: number; actor: string; action: string; entityType: string; entityId: string | null; reason: string | null; at: string; fields: string[] };

/** Recent audit trail entries (administrators only, enforced by RLS). */
export async function recentActivity(orgId: string): Promise<Activity[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("audit_logs")
    .select("id, actor_user_id, action, entity_type, entity_id, changes, reason, created_at")
    .eq("organisation_id", orgId)
    .order("created_at", { ascending: false })
    .limit(12);
  const actorIds = [...new Set((data ?? []).map((a) => a.actor_user_id).filter(Boolean))] as string[];
  const { data: profiles } = actorIds.length ? await supabase.from("user_profiles").select("id, full_name").in("id", actorIds) : { data: [] };
  const names = new Map((profiles ?? []).map((p: { id: string; full_name: string }) => [p.id, p.full_name]));
  return (data ?? []).map((a) => ({
    id: a.id,
    actor: (a.actor_user_id && names.get(a.actor_user_id)) || "System",
    action: a.action,
    entityType: a.entity_type,
    entityId: a.entity_id,
    reason: a.reason,
    at: a.created_at,
    fields: a.action === "update" && a.changes && typeof a.changes === "object" ? Object.keys(a.changes as object) : [],
  }));
}

export type OnShift = { attendanceId: string; shiftId: string; title: string; worker: string; clockInAt: string; endsAt: string };

/** Workers clocked in and not yet clocked out (live attendance). */
export async function onShiftNow(orgId: string): Promise<OnShift[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("shift_attendance")
    .select("id, shift_id, clock_in_at, employees(first_name, last_name), shifts(title, ends_at)")
    .eq("organisation_id", orgId)
    .not("clock_in_at", "is", null)
    .is("clock_out_at", null)
    .order("clock_in_at")
    .limit(50);
  type R = { id: string; shift_id: string; clock_in_at: string; employees: { first_name: string; last_name: string } | null; shifts: { title: string; ends_at: string } | null };
  return ((data ?? []) as unknown as R[]).map((r) => ({
    attendanceId: r.id,
    shiftId: r.shift_id,
    title: r.shifts?.title ?? "Shift",
    worker: r.employees ? `${r.employees.first_name} ${r.employees.last_name}` : "Worker",
    clockInAt: r.clock_in_at,
    endsAt: r.shifts?.ends_at ?? r.clock_in_at,
  }));
}

export type OpenException = { id: string; shiftId: string; kind: string; worker: string | null; reason: string; at: string; title: string };

export async function openAttendanceExceptions(orgId: string, limit = 8): Promise<{ rows: OpenException[]; total: number }> {
  const supabase = await createClient();
  const { data, count } = await supabase
    .from("attendance_exceptions")
    .select("id, shift_id, kind, reason, recorded_at, employees(first_name, last_name), shifts(title)", { count: "exact" })
    .eq("organisation_id", orgId)
    .eq("status", "open")
    .order("recorded_at", { ascending: false })
    .limit(limit);
  type R = { id: string; shift_id: string; kind: string; reason: string; recorded_at: string; employees: { first_name: string; last_name: string } | null; shifts: { title: string } | null };
  return {
    total: count ?? 0,
    rows: ((data ?? []) as unknown as R[]).map((r) => ({
      id: r.id,
      shiftId: r.shift_id,
      kind: r.kind,
      reason: r.reason,
      at: r.recorded_at,
      title: r.shifts?.title ?? "Shift",
      worker: r.employees ? `${r.employees.first_name} ${r.employees.last_name}` : null,
    })),
  };
}

/** Submitted progress notes waiting for a coordinator. */
export async function notesAwaiting(orgId: string): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from("progress_notes").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("status", "submitted");
  return count ?? 0;
}
