import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  CalendarClock,
  ClipboardList,
  Copy,
  MapPin,
  Pencil,
  Phone,
  Repeat,
  Users,
} from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { formatDateTime, fullName } from "@/lib/format";
import { formatShiftTime, toLocalParts } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { ShiftTimeline, type ShiftEvent } from "@/components/shift-timeline";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AllocationPanel,
  type Allocation,
  type Candidate,
} from "./allocation-panel";
import { ShiftActions } from "./shift-actions";
import { AttendanceCard, type AttendanceRow, type ExceptionRow } from "./attendance-card";
import { ChecklistPanel } from "@/components/checklist-panel";
import { loadShiftChecklists } from "@/lib/checklists";
import { getOpenVacancies, getVacancyEvents, toVacancyCards } from "@/lib/vacancies";
import { VacancyCard } from "@/components/vacancy-card";

export const metadata: Metadata = { title: "Shift" };

export default async function ShiftPage({
  params,
}: PageProps<"/roster/shifts/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "shifts.view_all")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();

  const { data: s } = await supabase
    .from("shifts")
    .select("*, support_types(name, requires_checklist), service_locations(name)")
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (!s) notFound();

  const editable = !["cancelled", "completed"].includes(s.status);
  const [
    { data: sp },
    { data: notes },
    { data: assignments },
    { data: candidates },
    { data: events },
    { data: attendanceData },
    { data: exceptionData },
  ] = await Promise.all([
    supabase
      .from("shift_participants")
      .select(
        "participant_id, participants(id, first_name, last_name, preferred_name)",
      )
      .eq("shift_id", id),
    supabase
      .from("shift_internal_notes")
      .select("notes")
      .eq("shift_id", id)
      .maybeSingle(),
    supabase
      .from("shift_assignments")
      .select(
        "id, status, offered_at, responded_at, decline_reason, override_reason, conflicts, employees(id, first_name, last_name)",
      )
      .eq("shift_id", id)
      .order("created_at"),
    editable
      ? supabase.rpc("suggest_workers", { p_shift: id })
      : Promise.resolve({ data: [] }),
    supabase
      .from("shift_events")
      .select("id, event, actor_user_id, employee_id, details, occurred_at")
      .eq("shift_id", id)
      .order("occurred_at")
      .order("id"),
    supabase
      .from("shift_attendance")
      .select(
        "id, assignment_id, clock_in_at, clock_out_at, worked_minutes, clock_in_method, clock_out_method, clock_in_location, clock_out_location, shift_completed, incomplete_tasks, attendance_corrections(id, field, old_value, new_value, reason, corrected_by, corrected_at)",
      )
      .eq("shift_id", id),
    supabase
      .from("attendance_exceptions")
      .select("id, kind, assignment_id, employee_id, reason, status, recorded_by, recorded_at, resolution")
      .eq("shift_id", id)
      .order("recorded_at"),
  ]);
  type Corr = { id: number; field: string; old_value: string | null; new_value: string | null; reason: string; corrected_by: string | null; corrected_at: string };
  type Att = {
    id: string; assignment_id: string; clock_in_at: string | null; clock_out_at: string | null; worked_minutes: number | null;
    clock_in_method: string | null; clock_out_method: string | null; clock_in_location: unknown; clock_out_location: unknown;
    shift_completed: boolean | null; incomplete_tasks: string | null; attendance_corrections: Corr[];
  };
  type Exc = { id: string; kind: string; assignment_id: string | null; employee_id: string | null; reason: string; status: string; recorded_by: string | null; recorded_at: string; resolution: string | null };
  const attendance = (attendanceData ?? []) as Att[];
  const exceptionsRaw = (exceptionData ?? []) as Exc[];
  const timeline = (events ?? []) as ShiftEvent[];
  const actorIds = [
    ...new Set(
      [
        ...timeline.map((e) => e.actor_user_id),
        s.contact_user_id,
        ...attendance.flatMap((a) => a.attendance_corrections.map((c) => c.corrected_by)),
        ...exceptionsRaw.map((x) => x.recorded_by),
      ].filter(
        Boolean,
      ) as string[],
    ),
  ];
  const { data: profiles } = actorIds.length
    ? await supabase
        .from("user_profiles")
        .select("id, full_name, phone")
        .in("id", actorIds)
    : { data: [] as { id: string; full_name: string; phone: string | null }[] };
  const people = Object.fromEntries(
    (profiles ?? []).map((p) => [p.id, p.full_name || "A team member"]),
  );
  const contact = (profiles ?? []).find((p) => p.id === s.contact_user_id);
  const one = <T,>(v: T | T[] | null) => (Array.isArray(v) ? v[0] : v) ?? null;
  const supportType = one(
    s.support_types as
      | { name: string; requires_checklist: boolean }
      | { name: string; requires_checklist: boolean }[]
      | null,
  );
  const [checklists, { data: shiftNotes }] = await Promise.all([
    loadShiftChecklists(id, timezone),
    supabase
      .from("progress_notes")
      .select("id, status, version, participants(first_name, last_name, preferred_name), employees(first_name, last_name)")
      .eq("shift_id", id),
  ]);
  type NoteRow = {
    id: string;
    status: string;
    version: number;
    participants: { first_name: string; last_name: string; preferred_name: string | null } | null;
    employees: { first_name: string; last_name: string } | null;
  };
  const notesForShift = (shiftNotes ?? []) as unknown as NoteRow[];
  const serviceLocation = one(
    s.service_locations as { name: string } | { name: string }[] | null,
  );

  type P = {
    id: string;
    first_name: string;
    last_name: string;
    preferred_name: string | null;
  };
  const participants = (sp ?? [])
    .map((r: { participants: P | P[] | null }) =>
      Array.isArray(r.participants) ? r.participants[0] : r.participants,
    )
    .filter(Boolean) as P[];
  type E = { id: string; first_name: string; last_name: string };
  const allocations: Allocation[] = (assignments ?? []).map(
    (a: Record<string, unknown>) => {
      const e = (
        Array.isArray(a.employees) ? a.employees[0] : a.employees
      ) as E;
      return {
        id: a.id as string,
        status: a.status as string,
        employeeId: e?.id,
        name: e ? `${e.first_name} ${e.last_name}` : "Unknown",
        when:
          (a.responded_at ?? a.offered_at)
            ? formatDateTime(
                (a.responded_at ?? a.offered_at) as string,
                timezone,
              )
            : null,
        declineReason: (a.decline_reason as string | null) ?? null,
        overrideReason: (a.override_reason as string | null) ?? null,
      };
    },
  );
  const live = allocations.filter((a) =>
    ["offered", "assigned", "accepted"].includes(a.status),
  );
  const time = formatShiftTime(s.starts_at, s.ends_at, timezone);
  const workerName = Object.fromEntries(allocations.map((a) => [a.id, a.name]));
  const byEmployee = Object.fromEntries(allocations.filter((a) => a.employeeId).map((a) => [a.employeeId, a.name]));
  const fmt = (iso: string | null) => (iso ? formatDateTime(iso, timezone) : "—");
  const local = (iso: string | null) => (iso ? toLocalParts(iso, timezone).floating.slice(0, 16) : "");
  const attendanceRows: AttendanceRow[] = allocations
    .filter((a) => ["assigned", "accepted"].includes(a.status) || attendance.some((t) => t.assignment_id === a.id))
    .map((a) => {
      const t = attendance.find((x) => x.assignment_id === a.id);
      return {
        assignmentId: a.id,
        worker: a.name,
        clockIn: t?.clock_in_at ? formatDateTime(t.clock_in_at, timezone) : null,
        clockOut: t?.clock_out_at ? formatDateTime(t.clock_out_at, timezone) : null,
        clockInLocal: local(t?.clock_in_at ?? s.starts_at),
        clockOutLocal: local(t?.clock_out_at ?? (t?.clock_in_at ? null : s.ends_at)),
        workedMinutes: t?.worked_minutes ?? null,
        inMethod: t?.clock_in_method ?? null,
        outMethod: t?.clock_out_method ?? null,
        hasLocation: Boolean(t?.clock_in_location || t?.clock_out_location),
        completed: t?.shift_completed ?? null,
        incompleteTasks: t?.incomplete_tasks ?? null,
        corrections: (t?.attendance_corrections ?? [])
          .sort((x, y) => x.id - y.id)
          .map((c) => ({
            id: c.id,
            field: c.field,
            from: fmt(c.old_value),
            to: fmt(c.new_value),
            reason: c.reason,
            by: (c.corrected_by && people[c.corrected_by]) || "A coordinator",
            at: formatDateTime(c.corrected_at, timezone),
          })),
      };
    });
  const exceptionRows: ExceptionRow[] = exceptionsRaw.map((x) => ({
    id: x.id,
    kind: x.kind,
    worker: (x.assignment_id && workerName[x.assignment_id]) || (x.employee_id && byEmployee[x.employee_id]) || null,
    reason: x.reason,
    status: x.status,
    at: formatDateTime(x.recorded_at, timezone),
    by: x.recorded_by ? (people[x.recorded_by] ?? "A team member") : "Detected automatically",
    resolution: x.resolution,
  }));
  const address = [
    s.address_line1,
    [s.suburb, s.state, s.postcode].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");

  const shiftVacancies = (await getOpenVacancies(session.active.organisationId)).filter((v) => v.shift_id === id);
  const vacancyCards = toVacancyCards(shiftVacancies, await getVacancyEvents(shiftVacancies.map((v) => v.vacancy_id)), timezone, new Date());

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {s.title} <StatusBadge value={s.status} />
          </span>
        }
        description={supportType?.name ?? label(s.category)}
        crumbs={[
          {
            label: "Roster",
            href: `/roster?date=${toLocalParts(s.starts_at, timezone).date}`,
          },
          { label: s.title },
        ]}
        actions={
          can(session.active, "shifts.manage") && (
            <>
              {editable && (
                <Button asChild variant="outline">
                  <Link href={`/roster/shifts/${id}/edit`}>
                    <Pencil /> Edit
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href={`/roster/shifts/new?duplicate=${id}`}>
                  <Copy /> Duplicate
                </Link>
              </Button>
              <ShiftActions
                shiftId={id}
                status={s.status}
                hasWorkers={live.length > 0}
              />
            </>
          )
        }
      />

      {s.status === "cancelled" && (
        <p className="mb-6 rounded-lg border bg-muted/40 p-4 text-sm">
          Cancelled {formatDateTime(s.cancelled_at, timezone)}
          {s.cancelled_reason && <> — {s.cancelled_reason}</>}
        </p>
      )}

      {vacancyCards.length > 0 && (
        <section className="mb-6 grid gap-3" aria-label="Cover needed">
          {vacancyCards.map((v) => (
            <VacancyCard key={v.vacancyId} v={v} canClose={can(session.active, "shifts.allocate")} showShiftLink={false} />
          ))}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div className="grid content-start gap-6">
          <Card>
            <CardContent className="grid gap-4 text-sm">
              <div className="flex gap-3">
                <CalendarClock
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div>
                  <div className="font-medium">{time.day}</div>
                  <div className="text-muted-foreground">{time.range}</div>
                </div>
              </div>
              <div className="flex gap-3">
                <Users
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div>
                  {participants.length ? (
                    participants.map((p) => (
                      <Link
                        key={p.id}
                        href={`/participants/${p.id}`}
                        className="block text-primary hover:underline"
                      >
                        {fullName(p)}
                      </Link>
                    ))
                  ) : (
                    <span className="text-muted-foreground">
                      No participants
                    </span>
                  )}
                  <div className="text-muted-foreground">
                    {s.required_workers} worker
                    {s.required_workers > 1 ? "s" : ""} needed
                  </div>
                </div>
              </div>
              <div className="flex gap-3">
                <MapPin
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div>
                  <div>
                    {s.location_name ?? "No location set"}
                    {serviceLocation && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {serviceLocation.name}
                      </span>
                    )}
                  </div>
                  {address && (
                    <div className="text-muted-foreground">{address}</div>
                  )}
                </div>
              </div>
              <div className="flex gap-3">
                <Phone
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div>
                  Contact:{" "}
                  {contact?.full_name || (
                    <span className="text-muted-foreground">not set</span>
                  )}
                </div>
              </div>
              {s.recurrence_id && (
                <div className="flex gap-3 text-muted-foreground">
                  <Repeat className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <div className="grid gap-1">
                    <span>Part of a repeating series</span>
                    {/* House roster patterns: change this and future shifts, or the whole pattern. Editing above changes this shift only. */}
                    {s.service_location_id && can(session.active, "shifts.manage") && !["completed", "cancelled", "in_progress"].includes(s.status) && (
                      <span className="flex flex-wrap gap-x-3">
                        <Link className="text-primary hover:underline" href={`/houses/${s.service_location_id}/roster?change=${s.id}`}>
                          Change this and future shifts
                        </Link>
                        <Link className="text-primary hover:underline" href={`/houses/${s.service_location_id}/roster?change=${s.id}&scope=all`}>
                          Change the whole pattern
                        </Link>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
          {(s.description || notes?.notes) && (
            <Card>
              <CardContent className="grid gap-4 text-sm">
                {s.description && (
                  <div>
                    <div className="font-medium">Description</div>
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                      {s.description}
                    </p>
                  </div>
                )}
                {notes?.notes && (
                  <div>
                    <div className="font-medium">Internal notes</div>
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                      {notes.notes}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Workers</CardTitle>
              <CardDescription>
                {live.length} of {s.required_workers} allocated. Offers wait for
                the worker to accept; assignments are confirmed straight away.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AllocationPanel
                shiftId={id}
                editable={
                  editable &&
                  s.status !== "draft" &&
                  can(session.active, "shifts.allocate")
                }
                isDraft={s.status === "draft"}
                canOverride={can(session.active, "shifts.override_conflicts")}
                allocations={allocations}
                candidates={(candidates ?? []) as Candidate[]}
              />
            </CardContent>
          </Card>
          {s.status !== "draft" && s.status !== "cancelled" && (
            <Card>
              <CardHeader>
                <CardTitle>Attendance</CardTitle>
              </CardHeader>
              <CardContent>
                <AttendanceCard
                  shiftId={id}
                  rows={attendanceRows}
                  exceptions={exceptionRows}
                  canEdit={can(session.active, "shifts.allocate")}
                  started={new Date(s.starts_at) < new Date()}
                />
              </CardContent>
            </Card>
          )}
          {s.status !== "draft" && s.status !== "cancelled" && (
            <Card>
              <CardContent>
                <ChecklistPanel
                  shiftId={id}
                  checklists={checklists}
                  canStart={["in_progress", "completed"].includes(s.status)}
                  readOnly
                  path={`/roster/shifts/${id}`}
                  required={supportType?.requires_checklist}
                />
              </CardContent>
            </Card>
          )}
          {s.status !== "draft" && s.status !== "cancelled" && (
            <Card>
              <CardHeader>
                <CardTitle>Progress notes</CardTitle>
              </CardHeader>
              <CardContent>
                {notesForShift.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No notes started yet.</p>
                ) : (
                  <ul className="grid gap-2 text-sm">
                    {notesForShift.map((n) => (
                      <li key={n.id} className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/notes/${n.id}`} className="font-medium hover:underline">
                          {n.participants ? `${n.participants.preferred_name || n.participants.first_name} ${n.participants.last_name}` : "Participant"}
                          {n.employees && ` · by ${n.employees.first_name} ${n.employees.last_name}`}
                        </Link>
                        <StatusBadge tone={n.status === "approved" ? "success" : n.status === "submitted" ? "info" : n.status === "returned" ? "warning" : "neutral"}>
                          {{ draft: "Draft", submitted: "Awaiting review", returned: "Returned", approved: "Approved" }[n.status] ?? n.status}
                        </StatusBadge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="size-4 text-primary" aria-hidden />{" "}
                History
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ShiftTimeline
                events={timeline}
                timezone={timezone}
                people={people}
                workers={Object.fromEntries(
                  allocations
                    .filter((a) => a.employeeId)
                    .map((a) => [a.employeeId, a.name]),
                )}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
