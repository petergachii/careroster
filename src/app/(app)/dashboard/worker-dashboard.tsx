import Link from "next/link";
import { CalendarCheck, CalendarOff, FileText, History, Inbox } from "lucide-react";
import { getMyEmployee, getMyShifts, type MyShift } from "@/lib/auth/employee";
import { createClient } from "@/lib/supabase/server";
import { WEEKDAYS } from "@/lib/domain";
import { formatDate, formatDateTime } from "@/lib/format";
import { notificationHref } from "@/lib/notifications";
import { toLocalParts } from "@/lib/tz";
import { EmptyState } from "@/components/empty-state";
import { ShiftCard } from "@/components/shift-card";
import { RespondButtons } from "../my-shifts/respond-buttons";
import { loadAvailability } from "../availability/data";
import { outstandingNotes } from "@/lib/notes/data";
import { NeedsAttention, Panel, Stat } from "./widgets";

export async function WorkerDashboard({
  orgId,
  userId,
  timezone,
}: {
  orgId: string;
  userId: string;
  timezone: string;
}) {
  const me = await getMyEmployee(orgId, userId);
  if (!me) {
    return (
      <EmptyState
        icon={CalendarOff}
        title="Your login isn't linked to an employee record yet"
        description="Ask your administrator to invite you from your employee record so your shifts appear here."
      />
    );
  }
  const now = new Date();
  const supabase = await createClient();
  const [
    shifts,
    upcoming,
    past,
    availability,
    { data: notes },
    { data: openAttendance },
  ] = await Promise.all([
    getMyShifts(me.id, now, new Date(now.getTime() + 7 * 864e5)),
    getMyShifts(me.id, now, new Date(now.getTime() + 28 * 864e5)),
    getMyShifts(me.id, new Date(now.getTime() - 14 * 864e5), now, true),
    loadAvailability(me.id, timezone),
    supabase
      .from("notifications")
      .select("id, title, body, entity_type, entity_id, read_at, created_at")
      .eq("organisation_id", orgId)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("shift_attendance")
      .select("shift_id, clock_in_at, shifts(title)")
      .eq("employee_id", me.id)
      .not("clock_in_at", "is", null)
      .is("clock_out_at", null)
      .maybeSingle(),
  ]);
  const clockedIn = openAttendance as unknown as {
    shift_id: string;
    clock_in_at: string;
    shifts: { title: string } | null;
  } | null;

  const notesDue = (await outstandingNotes(me.id)).filter((o) => o.status !== "draft" && o.status !== "returned").length;
  const today = toLocalParts(now, timezone).date;
  const offers = shifts.filter((s) => s.assignmentStatus === "offered");
  const mine = shifts.filter((s) => s.assignmentStatus !== "offered");
  const next = mine[0];
  const todays = mine.filter(
    (s) => toLocalParts(s.startsAt, timezone).date === today,
  );
  const week = mine.filter((s) => !todays.includes(s));
  const confirmedAhead = upcoming.filter(
    (s) =>
      s.assignmentStatus === "accepted" || s.assignmentStatus === "assigned",
  ).length;
  const worked = past
    .filter(
      (s) =>
        (s.assignmentStatus === "accepted" ||
          s.assignmentStatus === "assigned") &&
        s.shiftStatus !== "cancelled" &&
        s.endsAt <= now.toISOString(),
    )
    .reverse();

  const card = (s: MyShift, respond = false) => (
    <ShiftCard
      key={s.assignmentId}
      href={`/my-shifts/${s.shiftId}`}
      title={s.title}
      startsAt={s.startsAt}
      endsAt={s.endsAt}
      timezone={timezone}
      status={s.assignmentStatus}
      participants={s.participants}
      location={[s.location, s.suburb].filter(Boolean).join(", ") || null}
    >
      {respond && (
        <RespondButtons
          assignmentId={s.assignmentId}
          status={s.assignmentStatus}
          size="sm"
        />
      )}
    </ShiftCard>
  );

  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
    d,
    hours: availability.windows
      .filter((w) => w.day === d)
      .map((w) => `${w.start}–${w.end}`),
  }));

  return (
    <div className="grid gap-6">
      {clockedIn && (
        <Link
          href={`/my-shifts/${clockedIn.shift_id}`}
          className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm hover:bg-primary/10"
        >
          <span>
            <span className="font-semibold">You&apos;re clocked in</span> to{" "}
            {clockedIn.shifts?.title ?? "a shift"} since{" "}
            {formatDateTime(clockedIn.clock_in_at, timezone)}
          </span>
          <span className="font-medium text-primary">Clock out →</span>
        </Link>
      )}
      <NeedsAttention
        items={[
          { key: "offers", label: "Shift offers to answer", count: upcoming.filter((s) => s.assignmentStatus === "offered").length, href: "/my-shifts", tone: "warning" },
          { key: "notes", label: "Progress notes to write", count: notesDue, href: "/notes", tone: "warning" },
        ]}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid content-start gap-6">
          {offers.length > 0 && (
            <Panel
              title={`Shift offers (${offers.length})`}
              description="Respond so your coordinator can plan"
              href="/my-shifts"
            >
              <div className="grid gap-2">
                {offers.slice(0, 3).map((s) => card(s, true))}
              </div>
            </Panel>
          )}
          <Panel title="Next shift" href="/my-shifts" linkLabel="My shifts">
            {next ? (
              card(next, next.assignmentStatus === "assigned")
            ) : (
              <p className="text-sm text-muted-foreground">
                Nothing rostered in the next 7 days.
              </p>
            )}
          </Panel>
          <Panel title="Today">
            {todays.length ? (
              <div className="grid gap-2">{todays.map((s) => card(s))}</div>
            ) : (
              <p className="text-sm text-muted-foreground">No shifts today.</p>
            )}
          </Panel>
          <Panel title="This week">
            {week.length ? (
              <div className="grid gap-2">{week.map((s) => card(s))}</div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No other shifts this week.
              </p>
            )}
          </Panel>
          {worked.length > 0 && (
            <Panel title="Recent shifts" description="Last 14 days">
              <div className="grid gap-2">
                {worked.slice(0, 5).map((s) => card(s))}
              </div>
            </Panel>
          )}
        </div>
        <div className="grid content-start gap-6">
          <Panel title="Notifications" href="/notifications">
            {notes && notes.length ? (
              <ul className="grid gap-3 text-sm">
                {notes.map((n) => {
                  const href = notificationHref(n, null);
                  const inner = (
                    <>
                      <span className={n.read_at ? "" : "font-semibold"}>
                        {n.title}
                      </span>
                      {n.body && (
                        <span className="block text-muted-foreground">
                          {n.body}
                        </span>
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {formatDateTime(n.created_at, timezone)}
                      </span>
                    </>
                  );
                  return (
                    <li key={n.id}>
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {inner}
                        </Link>
                      ) : (
                        inner
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No notifications.</p>
            )}
          </Panel>
          <Panel
            title="My availability"
            href="/availability"
            linkLabel="Update"
          >
            <ul className="grid grid-cols-[3rem_1fr] gap-x-2 gap-y-1 text-sm">
              {days.map(({ d, hours }) => (
                <li key={d} className="contents">
                  <span className="font-medium">{WEEKDAYS[d]}</span>
                  <span className="text-muted-foreground">
                    {hours.length ? hours.join(", ") : "—"}
                  </span>
                </li>
              ))}
            </ul>
            {availability.away.length > 0 && (
              <div className="mt-4 grid gap-1 text-sm">
                <span className="font-medium">Upcoming time away</span>
                {availability.away.slice(0, 3).map((u) => (
                  <span key={u.id} className="text-muted-foreground">
                    {formatDate(u.from)}
                    {u.to !== u.from && ` – ${formatDate(u.to)}`} ·{" "}
                    {u.kind === "leave" ? `Leave (${u.status})` : "Unavailable"}
                  </span>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
      <section aria-label="Overview" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label="Offers"
          value={
            upcoming.filter((s) => s.assignmentStatus === "offered").length
          }
          icon={Inbox}
          tone="warning"
          href="/my-shifts"
        />
        <Stat
          label="Confirmed"
          value={confirmedAhead}
          icon={CalendarCheck}
          href="/my-shifts"
        />
        <Stat label="Past 14 days" value={worked.length} icon={History} />
        <Stat label="Notes to write" value={notesDue} icon={FileText} tone="warning" href="/notes" />
      </section>
    </div>
  );
}
