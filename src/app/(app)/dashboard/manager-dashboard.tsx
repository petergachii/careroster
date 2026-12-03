import {
  FileText,
  Ban,
  CalendarClock,
  CalendarDays,
  TriangleAlert,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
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
import {
  ActivityPanel,
  ConflictsPanel,
  Panel,
  ShiftList,
  Stat,
  WorkforcePanel,
} from "./widgets";

const UNFILLED = ["open", "offered", "declined"];

/** Administrator and coordinator dashboards. Administrators also see org totals and the audit trail. */
export async function ManagerDashboard({
  orgId,
  timezone,
  isAdmin,
}: {
  orgId: string;
  timezone: string;
  isAdmin: boolean;
}) {
  const now = new Date();
  const today = localDay(timezone);
  const in7 = localDay(timezone, 7).start;
  const in14 = localDay(timezone, 14).start;
  const weekAgo = new Date(now.getTime() - 7 * 864e5);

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
    loadShifts(orgId, {
      from: today.start,
      to: today.end,
      excludeStatuses: ["cancelled", "draft"],
    }),
    loadShifts(orgId, { from: now, to: in14, statuses: UNFILLED }),
    loadShifts(orgId, {
      from: today.end,
      to: in7,
      excludeStatuses: ["cancelled", "draft"],
      limit: 50,
    }),
    loadShifts(orgId, {
      statuses: ["cancelled"],
      cancelledSince: weekAgo,
      orderBy: "updated_at",
      ascending: false,
      limit: 20,
    }),
    isAdmin
      ? Promise.resolve([])
      : loadShifts(orgId, {
          from: now,
          orderBy: "updated_at",
          ascending: false,
          limit: 6,
        }),
    upcomingConflicts(orgId),
    isAdmin ? countActive(orgId) : Promise.resolve(null),
    isAdmin ? recentActivity(orgId) : Promise.resolve([]),
  ]);
  const [workforce, onShift, exceptions, notesWaiting] = await Promise.all([
    workforceToday(orgId, timezone, todays),
    onShiftNow(orgId),
    openAttendanceExceptions(orgId),
    notesAwaiting(orgId),
  ]);
  const todayUnfilled = todays.filter((s) => s.filled < s.required).length;

  return (
    <div className="grid gap-6">
      <div
        className={`grid gap-4 sm:grid-cols-2 ${isAdmin ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}
      >
        {totals && (
          <Stat
            label="Active participants"
            value={totals.participants}
            icon={UserRound}
            href="/participants"
          />
        )}
        {totals && (
          <Stat
            label="Active employees"
            value={totals.employees}
            icon={Users}
            href="/employees"
          />
        )}
        <Stat
          label="Shifts today"
          value={todays.length}
          icon={CalendarDays}
          href={`/roster?date=${today.date}`}
        />
        <Stat
          label="Need workers (14 days)"
          value={unfilled.length}
          icon={TriangleAlert}
          tone="warning"
          href="/roster"
        />
        <Stat label="Cancelled (7 days)" value={cancelled.length} icon={Ban} />
        <Stat label="Notes awaiting review" value={notesWaiting} icon={FileText} tone="warning" href="/notes" />
        {!isAdmin && (
          <Stat
            label="Conflicts to review"
            value={conflicts.length}
            icon={CalendarClock}
            tone="danger"
          />
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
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
        <Panel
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
            <p className="text-sm text-muted-foreground">No open exceptions.</p>
          )}
        </Panel>
        <Panel title="Workforce today">
          <WorkforcePanel data={workforce} />
        </Panel>
        <Panel
          title="Upcoming scheduling conflicts"
          description="Allocated workers whose situation has changed, e.g. approved leave"
        >
          <ConflictsPanel rows={conflicts} timezone={timezone} />
        </Panel>
        {isAdmin ? (
          <>
            <Panel title="Upcoming shifts" description="Next 7 days">
              <ShiftList
                shifts={upcoming}
                timezone={timezone}
                empty="Nothing rostered for the next week."
                max={5}
              />
            </Panel>
            <Panel title="Recent activity" description="From the audit log">
              <ActivityPanel rows={activity} timezone={timezone} />
            </Panel>
          </>
        ) : (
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
