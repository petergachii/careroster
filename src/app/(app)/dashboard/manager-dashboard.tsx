import {
  Ban,
  CalendarDays,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
import { can, type PermissionHolder } from "@/lib/auth/permissions";
import { label } from "@/lib/domain";
import { formatDateTime } from "@/lib/format";
import {
  countActive,
  loadShifts,
  localDay,
  notesAwaiting,
  onShiftNow,
  openAttendanceExceptions,
  recentActivity,
  upcomingConflicts,
  workforceToday,
} from "./data";
import { summariseCompliance, type ComplianceRow } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";
import {
  ActivityPanel,
  NeedsAttention,
  ConflictsPanel,
  Panel,
  ShiftList,
  Stat,
  WorkforcePanel,
} from "./widgets";

const UNFILLED = ["open", "offered", "declined"];

/**
 * Manager-workspace dashboard. Each section appears only when the role holds
 * the permission behind it, so a custom role never sees misleading zeros for
 * data it cannot read (the database would return nothing anyway).
 */
export async function ManagerDashboard({
  orgId,
  timezone,
  isAdmin,
  holder,
}: {
  orgId: string;
  timezone: string;
  isAdmin: boolean;
  holder: PermissionHolder;
}) {
  const roster = can(holder, "shifts.view_all");
  const seeParticipants = can(holder, "participants.view");
  const seeEmployees = can(holder, "employees.view");
  const seeAttendance = can(holder, "attendance.view_all");
  const seeNotes = can(holder, "notes.view_all");
  const seeAudit = can(holder, "audit.view");
  const seeWorkforce = seeEmployees && can(holder, "availability.view_all");
  const seeDocuments = can(holder, "documents.view");
  const now = new Date();
  const today = localDay(timezone);
  const in7 = localDay(timezone, 7).start;
  const in14 = localDay(timezone, 14).start;
  const weekAgo = new Date(now.getTime() - 7 * 864e5);

  const noShifts = () =>
    Promise.resolve([] as Awaited<ReturnType<typeof loadShifts>>);
  const [
    todays,
    unfilled,
    upcoming,
    cancelled,
    recentlyChanged,
    conflicts,
    totals,
    activity,
  ] = await Promise.all([
    roster
      ? loadShifts(orgId, {
          from: today.start,
          to: today.end,
          excludeStatuses: ["cancelled", "draft"],
        })
      : noShifts(),
    roster
      ? loadShifts(orgId, { from: now, to: in14, statuses: UNFILLED })
      : noShifts(),
    roster
      ? loadShifts(orgId, {
          from: today.end,
          to: in7,
          excludeStatuses: ["cancelled", "draft"],
          limit: 50,
        })
      : noShifts(),
    roster
      ? loadShifts(orgId, {
          statuses: ["cancelled"],
          cancelledSince: weekAgo,
          orderBy: "updated_at",
          ascending: false,
          limit: 20,
        })
      : noShifts(),
    roster && !isAdmin
      ? loadShifts(orgId, {
          from: now,
          orderBy: "updated_at",
          ascending: false,
          limit: 6,
        })
      : noShifts(),
    roster ? upcomingConflicts(orgId) : Promise.resolve([]),
    seeParticipants || seeEmployees
      ? countActive(orgId)
      : Promise.resolve(null),
    seeAudit ? recentActivity(orgId) : Promise.resolve([]),
  ]);
  const [workforce, onShift, exceptions, notesWaiting, documents] = await Promise.all([
    seeWorkforce
      ? workforceToday(orgId, timezone, todays)
      : Promise.resolve(null),
    seeAttendance ? onShiftNow(orgId) : Promise.resolve(null),
    seeAttendance ? openAttendanceExceptions(orgId) : Promise.resolve(null),
    seeNotes ? notesAwaiting(orgId) : Promise.resolve(null),
    seeDocuments
      ? createClient()
          .then((s) => s.rpc("document_compliance", { p_org: orgId }))
          .then(({ data }) => summariseCompliance((data ?? []) as ComplianceRow[]))
      : Promise.resolve(null),
  ]);
  const todayUnfilled = todays.filter((s) => s.filled < s.required).length;

  return (
    <div className="grid gap-6">
      {!roster &&
        !totals &&
        !seeAttendance &&
        notesWaiting === null &&
        !seeAudit && (
          <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            Your role does not include the roster or reporting figures. Use the
            menu to open the areas you work in.
          </p>
        )}
      <NeedsAttention
        items={[
          ...(roster
            ? [
                { key: "today", label: "Shifts today still need workers", count: todayUnfilled, href: `/roster?date=${today.date}`, tone: "danger" as const },
                { key: "unfilled", label: "Shifts in the next 14 days need workers", count: unfilled.length - todayUnfilled, href: "/roster", tone: "warning" as const },
              ]
            : []),
          ...(exceptions ? [{ key: "attendance", label: "Attendance exceptions to resolve", count: exceptions.total, href: "#attendance-exceptions", tone: "danger" as const }] : []),
          ...(documents
            ? [
                { key: "docs-expired", label: "Documents expired", count: documents.expired, href: "/documents?status=expired", tone: "danger" as const },
                { key: "docs-missing", label: "Required documents missing", count: documents.missing, href: "/documents?status=missing", tone: "danger" as const },
                { key: "docs-review", label: "Documents awaiting review", count: documents.review, href: "/documents?status=review", tone: "warning" as const },
                { key: "docs-expiring", label: "Documents expiring soon", count: documents.expiring, href: "/documents?status=expiring", tone: "warning" as const },
              ]
            : []),
          ...(notesWaiting !== null ? [{ key: "notes", label: "Progress notes awaiting review", count: notesWaiting, href: "/notes", tone: "warning" as const }] : []),
          ...(roster && !isAdmin ? [{ key: "conflicts", label: "Scheduling conflicts to review", count: conflicts.length, href: "#conflicts", tone: "warning" as const }] : []),
        ]}
      />

      <section aria-label="Overview" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {totals && seeParticipants && (
          <Stat label="Active participants" value={totals.participants} icon={UserRound} href="/participants" />
        )}
        {totals && seeEmployees && <Stat label="Active employees" value={totals.employees} icon={Users} href="/employees" />}
        {roster && (
          <>
            <Stat label="Shifts today" value={todays.length} icon={CalendarDays} href={`/roster?date=${today.date}`} />
            <Stat label="Cancelled (7 days)" value={cancelled.length} icon={Ban} />
          </>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {roster && (
          <>
            <Panel
              title="Today"
              description={
                todays.length
                  ? `${todays.length} shift${todays.length > 1 ? "s" : ""}${todayUnfilled ? `, ${todayUnfilled} still need workers` : ", all staffed"}`
                  : undefined
              }
              href={`/roster?date=${today.date}`}
              linkLabel="Open roster"
            >
              <ShiftList
                shifts={todays}
                timezone={timezone}
                empty="No shifts today."
              />
            </Panel>
            <Panel
              title="Shifts that need workers"
              description="Next 14 days"
              href="/roster"
            >
              <ShiftList
                shifts={unfilled}
                timezone={timezone}
                empty="Every shift in the next two weeks is staffed."
              />
            </Panel>
          </>
        )}
        {onShift && (
          <Panel
            title={`On shift now (${onShift.length})`}
            description="Clocked in and not yet clocked out"
          >
            {onShift.length ? (
              <ul className="grid gap-2 text-sm">
                {onShift.map((o) => (
                  <li
                    key={o.attendanceId}
                    className="flex flex-wrap items-baseline justify-between gap-2"
                  >
                    <Link
                      href={`/roster/shifts/${o.shiftId}`}
                      className="font-medium hover:underline"
                    >
                      {o.worker}
                    </Link>
                    <span className="text-muted-foreground">
                      {o.title} · in {formatDateTime(o.clockInAt, timezone)}
                      {new Date(o.endsAt) < now && (
                        <span className="text-destructive">
                          {" "}
                          · past finish time
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Nobody is clocked in right now.
              </p>
            )}
          </Panel>
        )}
        {exceptions && (
          <Panel
            id="attendance-exceptions"
            title={`Attendance exceptions (${exceptions.total} open)`}
            description="Late, early, missed clock-ins and outs, no-shows, cancellations"
          >
            {exceptions.rows.length ? (
              <ul className="grid gap-3 text-sm">
                {exceptions.rows.map((x) => (
                  <li key={x.id}>
                    <Link
                      href={`/roster/shifts/${x.shiftId}`}
                      className="font-medium hover:underline"
                    >
                      {label(x.kind)}
                      {x.worker && ` · ${x.worker}`}
                    </Link>
                    <span className="block text-muted-foreground">
                      {x.title} · {formatDateTime(x.at, timezone)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No open exceptions.
              </p>
            )}
          </Panel>
        )}
        {workforce && (
          <Panel title="Workforce today">
            <WorkforcePanel data={workforce} />
          </Panel>
        )}
        {roster && (
          <Panel
            id="conflicts"
            title="Upcoming scheduling conflicts"
            description="Allocated workers whose situation has changed, e.g. approved leave"
          >
            <ConflictsPanel rows={conflicts} timezone={timezone} />
          </Panel>
        )}
        {roster && isAdmin && (
          <Panel title="Upcoming shifts" description="Next 7 days">
            <ShiftList
              shifts={upcoming}
              timezone={timezone}
              empty="Nothing rostered for the next week."
              max={5}
            />
          </Panel>
        )}
        {seeAudit && (
          <Panel title="Recent activity" description="From the audit log">
            <ActivityPanel rows={activity} timezone={timezone} />
          </Panel>
        )}
        {roster && !isAdmin && (
          <Panel title="Recently changed shifts">
            <ShiftList
              shifts={recentlyChanged}
              timezone={timezone}
              empty="No recent changes."
              max={5}
            />
          </Panel>
        )}
        {cancelled.length > 0 && (
          <Panel title="Recent cancellations" description="Last 7 days">
            <ShiftList
              shifts={cancelled}
              timezone={timezone}
              empty=""
              max={4}
            />
          </Panel>
        )}
      </div>
    </div>
  );
}
