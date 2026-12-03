import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { fromLocal, toLocalParts } from "@/lib/tz";
import { SHIFT_STATUS_COLOR, type ShiftStatus } from "@/lib/domain";

/**
 * Calendar feed. The calendar runs in "floating" time: it sends and receives
 * the organisation's wall-clock times, which are converted here using the
 * organisation's time zone. Data access is still RLS-scoped to the user.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.active || !can(session.active.role, "shifts.view_all")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { organisationId, timezone } = session.active;
  const sp = request.nextUrl.searchParams;
  const wall = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v.slice(0, 19) : null);
  const start = wall(sp.get("start"));
  const end = wall(sp.get("end"));
  if (!start || !end) return NextResponse.json({ error: "start and end are required" }, { status: 400 });

  const employee = sp.get("employee") || "";
  const participant = sp.get("participant") || "";
  const status = sp.get("status") || "";
  const location = (sp.get("location") || "").trim().toLowerCase();

  const supabase = await createClient();
  let q = supabase
    .from("shifts")
    .select(
      "id, title, category, status, starts_at, ends_at, location_name, suburb, required_workers, " +
        "shift_participants(participant_id, participants(first_name, last_name, preferred_name)), " +
        "shift_assignments(employee_id, status, employees(first_name, last_name))",
    )
    .eq("organisation_id", organisationId)
    .lt("starts_at", fromLocal(end, timezone).toISOString())
    .gt("ends_at", fromLocal(start, timezone).toISOString())
    .order("starts_at")
    .limit(2000);
  if (status === "unfilled") q = q.in("status", ["open", "offered", "declined"]);
  else if (status) q = q.eq("status", status);
  else q = q.neq("status", "cancelled");

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: "Couldn't load shifts" }, { status: 500 });

  type Row = {
    id: string;
    title: string;
    category: string;
    status: string;
    starts_at: string;
    ends_at: string;
    location_name: string | null;
    suburb: string | null;
    required_workers: number;
    shift_participants: { participant_id: string; participants: { first_name: string; last_name: string; preferred_name: string | null } | null }[];
    shift_assignments: { employee_id: string; status: string; employees: { first_name: string; last_name: string } | null }[];
  };

  const events = ((data ?? []) as unknown as Row[])
    .filter((s) => !participant || s.shift_participants.some((p) => p.participant_id === participant))
    .filter((s) => !employee || s.shift_assignments.some((a) => a.employee_id === employee && ["offered", "assigned", "accepted"].includes(a.status)))
    .filter((s) => !location || `${s.location_name ?? ""} ${s.suburb ?? ""}`.toLowerCase().includes(location))
    .map((s) => {
      const workers = s.shift_assignments
        .filter((a) => ["offered", "assigned", "accepted"].includes(a.status) && a.employees)
        .map((a) => `${a.employees!.first_name} ${a.employees!.last_name}${a.status === "offered" ? " (offered)" : ""}`);
      const participants = s.shift_participants.filter((p) => p.participants).map((p) => fullName(p.participants!));
      const filled = s.shift_assignments.filter((a) => ["assigned", "accepted"].includes(a.status)).length;
      return {
        id: s.id,
        title: s.title,
        start: toLocalParts(s.starts_at, timezone).floating,
        end: toLocalParts(s.ends_at, timezone).floating,
        classNames: [`shift-${s.status}`],
        backgroundColor: SHIFT_STATUS_COLOR[s.status as ShiftStatus],
        borderColor: SHIFT_STATUS_COLOR[s.status as ShiftStatus],
        editable: !["cancelled", "completed", "in_progress"].includes(s.status),
        extendedProps: {
          status: s.status,
          category: s.category,
          participants,
          workers,
          unfilled: filled < s.required_workers && s.status !== "cancelled",
          location: s.location_name ?? s.suburb ?? "",
        },
      };
    });

  return NextResponse.json(events, { headers: { "Cache-Control": "private, no-store" } });
}
