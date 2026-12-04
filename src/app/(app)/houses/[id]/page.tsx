import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireOrgSession } from "@/lib/auth/session";
import { can, canAny } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { todayIn } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { coverageGaps, daysLabel, groupAssignments, roleLabel, shortTime, typeLabel, type CoverageSlot, type HouseAssignment } from "@/lib/houses";
import { formatShiftTime, fromLocal, toLocalParts } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssignmentForm, DeleteRequirement, EndAssignment, RequirementForm, type Requirement } from "./forms";

export const metadata: Metadata = { title: "House" };

type Assignment = HouseAssignment & { employees: { first_name: string; last_name: string } | null };
type ShiftRow = {
  id: string;
  title: string;
  status: string;
  starts_at: string;
  ends_at: string;
  required_workers: number;
  shift_assignments: { employee_id: string; status: string; employees: { first_name: string; last_name: string } | null }[];
  shift_attendance: { employee_id: string; clock_in_at: string | null; clock_out_at: string | null }[];
};

export default async function HousePage({ params }: PageProps<"/houses/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  const { organisationId, timezone, locationIds } = session.active;
  if (!canAny(session.active, ["shifts.view_all", "employees.view", "houses.manage"])) redirect("/dashboard");
  if (locationIds !== null && !locationIds.includes(id)) notFound();
  const canManage = can(session.active, "houses.manage");
  const canSeeShifts = can(session.active, "shifts.view_all");
  const supabase = await createClient();
  const today = todayIn(timezone);
  const dayStart = fromLocal(`${today}T00:00:00`, timezone).toISOString();
  const horizon = new Date(Date.parse(dayStart) + 14 * 86_400_000).toISOString();

  const [{ data: house }, { data: team }, { data: reqs }, { data: emps }, coverage, shifts] = await Promise.all([
    supabase.from("service_locations").select("id, name, kind, address_line1, suburb, state, postcode, phone").eq("id", id).eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("house_assignments").select("*, employees(first_name, last_name)").eq("location_id", id).order("starts_on", { ascending: false }),
    supabase.from("house_staffing_requirements").select("*").eq("location_id", id).eq("active", true).order("start_time"),
    canManage
      ? supabase.from("employees").select("id, first_name, last_name").eq("organisation_id", organisationId).neq("status", "inactive").order("first_name")
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string }[] }),
    canSeeShifts ? supabase.rpc("house_coverage", { p_location: id, p_from: today, p_days: 14 }) : Promise.resolve({ data: [] }),
    canSeeShifts
      ? supabase
          .from("shifts")
          .select("id, title, status, starts_at, ends_at, required_workers, shift_assignments(employee_id, status, employees(first_name, last_name)), shift_attendance(employee_id, clock_in_at, clock_out_at)")
          .eq("service_location_id", id)
          .neq("status", "cancelled")
          .gte("ends_at", dayStart)
          .lt("starts_at", horizon)
          .order("starts_at")
      : Promise.resolve({ data: [] }),
  ]);
  if (!house) notFound();

  const name = (e: { first_name: string; last_name: string } | null) => (e ? `${e.first_name} ${e.last_name}` : "Employee");
  const groups = groupAssignments((team ?? []) as Assignment[], today);
  const slots = (coverage.data ?? []) as CoverageSlot[];
  const { gaps, short } = coverageGaps(slots);
  const allShifts = (shifts.data ?? []) as unknown as ShiftRow[];
  const live = (s: ShiftRow) => s.shift_assignments.filter((a) => ["assigned", "accepted"].includes(a.status));
  const todays = allShifts.filter((s) => toLocalParts(s.starts_at, timezone).date === today);
  const unfilled = allShifts.filter((s) => s.status !== "draft" && live(s).length < s.required_workers);
  const requirements = (reqs ?? []) as Requirement[];
  const teamIds = new Set(groups.current.map((a) => a.employee_id));
  const addable = (emps ?? []).map((e) => ({ id: e.id, name: `${e.first_name} ${e.last_name}` }));

  const assignmentRow = (a: Assignment, editable: boolean) => (
    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 last:border-0">
      <div className="grid gap-0.5 text-sm">
        <span className="font-medium">
          {name(a.employees)} {a.team_role !== "member" && <StatusBadge tone="info">{roleLabel(a.team_role)}</StatusBadge>}
        </span>
        <span className="text-muted-foreground">
          {typeLabel(a.assignment_type)} · from {formatDate(a.starts_on)}
          {a.ends_on && ` to ${formatDate(a.ends_on)}`}
          {a.end_reason && ` · ${a.end_reason}`}
        </span>
        {a.notes && <span className="text-muted-foreground">{a.notes}</span>}
      </div>
      {editable && (
        <div className="flex flex-wrap gap-1">
          <AssignmentForm locationId={id} employees={addable} assignment={a} today={today} />
          {!a.ends_on && <EndAssignment locationId={id} assignment={a} name={name(a.employees)} today={today} />}
        </div>
      )}
    </li>
  );

  return (
    <>
      <PageHeader
        title={house.name}
        description={[label(house.kind), [house.address_line1, house.suburb, house.state, house.postcode].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Houses", href: "/houses" }, { label: house.name }]}
        actions={
          canSeeShifts && (
            <Button asChild>
              <Link href={`/houses/${id}/roster`}>
                <CalendarDays /> Roster
              </Link>
            </Button>
          )
        }
      />

      {canSeeShifts && gaps.length > 0 && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle aria-hidden />
          <AlertDescription>
            {gaps.length} staffing {gaps.length === 1 ? "window is" : "windows are"} short in the next 14 days ({short} {short === 1 ? "worker" : "workers"} needed).
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Team</CardTitle>
            <CardDescription>Employees can be on several house teams. Ended assignments are kept below.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {groups.current.length ? (
              <ul>{groups.current.map((a) => assignmentRow(a as Assignment, canManage))}</ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nobody is on this house&apos;s team yet.</p>
            )}
            {groups.upcoming.length > 0 && (
              <div>
                <p className="text-sm font-medium">Starting later</p>
                <ul>{groups.upcoming.map((a) => assignmentRow(a as Assignment, canManage))}</ul>
              </div>
            )}
            {canManage && <AssignmentForm locationId={id} employees={addable.filter((e) => !teamIds.has(e.id))} today={today} />}
            {groups.past.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Previous team members ({groups.past.length})</summary>
                <ul className="mt-2">{groups.past.map((a) => assignmentRow(a as Assignment, false))}</ul>
              </details>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Staffing requirements</CardTitle>
            <CardDescription>How many workers this house needs and when. Set per house; nothing is assumed.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {requirements.length === 0 && <p className="text-sm text-muted-foreground">No requirements set.</p>}
            <ul>
              {requirements.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 last:border-0">
                  <div className="grid gap-0.5 text-sm">
                    <span className="font-medium">{r.label}</span>
                    <span className="text-muted-foreground">
                      {daysLabel(r.days)} · {shortTime(r.start_time)}–{shortTime(r.end_time)}
                      {r.end_time <= r.start_time && " (overnight)"} · {r.workers_required} {r.workers_required === 1 ? "worker" : "workers"}
                      {(r.effective_from || r.effective_to) && ` · ${r.effective_from ? formatDate(r.effective_from) : "…"} to ${r.effective_to ? formatDate(r.effective_to) : "ongoing"}`}
                    </span>
                  </div>
                  {canManage && (
                    <div className="flex gap-1">
                      <RequirementForm locationId={id} requirement={r} />
                      <DeleteRequirement locationId={id} requirement={r} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {canManage && <RequirementForm locationId={id} />}
          </CardContent>
        </Card>

        {canSeeShifts && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Today</CardTitle>
              <CardDescription>Shifts at this house today, who is on them and whether they have clocked in.</CardDescription>
            </CardHeader>
            <CardContent>
              {todays.length === 0 ? (
                <p className="text-sm text-muted-foreground">No shifts today.</p>
              ) : (
                <ul className="grid gap-2">
                  {todays.map((s) => {
                    const t = formatShiftTime(s.starts_at, s.ends_at, timezone);
                    return (
                      <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm">
                        <div className="grid gap-1">
                          <Link href={`/roster/shifts/${s.id}`} className="font-medium text-primary hover:underline">
                            {s.title}
                          </Link>
                          <span className="text-muted-foreground">{t.range}</span>
                          <span>
                            {live(s).length
                              ? live(s)
                                  .map((a) => {
                                    const att = s.shift_attendance.find((x) => x.employee_id === a.employee_id);
                                    const state = att?.clock_out_at ? "finished" : att?.clock_in_at ? "clocked in" : "not clocked in";
                                    return `${name(a.employees)} (${state})`;
                                  })
                                  .join(", ")
                              : "Nobody allocated"}
                          </span>
                        </div>
                        <StatusBadge value={s.status} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        )}

        {canSeeShifts && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Coverage, next 14 days</CardTitle>
              <CardDescription>
                Confirmed counts the fewest workers on duty at any moment of the window. Relief counts confirmed workers who are relief, temporary or not on the team.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 sm:px-6">
              {slots.length === 0 ? (
                <p className="px-6 pb-6 text-sm text-muted-foreground sm:px-0">Add staffing requirements to see coverage.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>When</TableHead>
                      <TableHead>Window</TableHead>
                      <TableHead className="text-right">Needed</TableHead>
                      <TableHead className="text-right">Confirmed</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Offered</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Relief</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {slots.map((s) => {
                      const t = formatShiftTime(s.starts_at, s.ends_at, timezone);
                      const gap = s.required - s.confirmed;
                      return (
                        <TableRow key={`${s.requirement_id}-${s.starts_at}`}>
                          <TableCell className="whitespace-nowrap">{t.day.replace(/ \d{4}$/, "")}</TableCell>
                          <TableCell>
                            {s.label}
                            <span className="block text-xs text-muted-foreground">{t.range}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{s.required}</TableCell>
                          <TableCell className="text-right tabular-nums">{s.confirmed}</TableCell>
                          <TableCell className="hidden text-right tabular-nums sm:table-cell">{s.offered}</TableCell>
                          <TableCell className="hidden text-right tabular-nums sm:table-cell">{s.relief}</TableCell>
                          <TableCell>
                            {gap > 0 ? <StatusBadge tone="danger">{gap} short</StatusBadge> : <StatusBadge tone="success">Covered</StatusBadge>}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        )}

        {canSeeShifts && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Unfilled shifts, next 14 days</CardTitle>
            </CardHeader>
            <CardContent>
              {unfilled.length === 0 ? (
                <p className="text-sm text-muted-foreground">Every published shift has its workers.</p>
              ) : (
                <ul className="grid gap-2">
                  {unfilled.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <Link href={`/roster/shifts/${s.id}`} className="text-primary hover:underline">
                        {s.title} · {formatShiftTime(s.starts_at, s.ends_at, timezone).full}
                      </Link>
                      <StatusBadge tone="warning">
                        {live(s).length} of {s.required_workers} allocated
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
