import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarCheck, CalendarOff } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getMyEmployee, getMyShifts, type MyShift } from "@/lib/auth/employee";
import { toLocalParts } from "@/lib/tz";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ShiftCard } from "@/components/shift-card";
import { RespondButtons } from "./respond-buttons";

export const metadata: Metadata = { title: "My shifts" };

export default async function MyShiftsPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "shifts.respond")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const me = await getMyEmployee(organisationId, session.userId);
  if (!me) {
    return (
      <>
        <PageHeader title="My shifts" crumbs={[{ label: "My shifts" }]} />
        <EmptyState icon={CalendarOff} title="Your login isn't linked to an employee record" description="Ask your administrator to invite you from your employee record." />
      </>
    );
  }

  const now = new Date();
  const in28 = new Date(now.getTime() + 28 * 864e5);
  const past14 = new Date(now.getTime() - 14 * 864e5);
  const [upcoming, recent] = await Promise.all([
    getMyShifts(me.id, now, in28),
    getMyShifts(me.id, past14, now, true),
  ]);

  const today = toLocalParts(now, timezone).date;
  const offers = upcoming.filter((s) => s.assignmentStatus === "offered");
  const confirmed = upcoming.filter((s) => s.assignmentStatus !== "offered");
  const todays = confirmed.filter((s) => toLocalParts(s.startsAt, timezone).date === today || s.startsAt <= now.toISOString());
  const later = confirmed.filter((s) => !todays.includes(s));
  const past = recent.filter((s) => s.endsAt <= now.toISOString()).reverse();

  const card = (s: MyShift, respond = false) => (
    <ShiftCard
      key={s.assignmentId}
      href={`/my-shifts/${s.shiftId}`}
      title={s.title}
      category={s.category}
      startsAt={s.startsAt}
      endsAt={s.endsAt}
      timezone={timezone}
      status={s.assignmentStatus}
      participants={s.participants}
      location={[s.location, s.suburb].filter(Boolean).join(", ") || null}
    >
      {respond && <RespondButtons assignmentId={s.assignmentId} status={s.assignmentStatus} size="sm" />}
    </ShiftCard>
  );

  return (
    <>
      <PageHeader title="My shifts" description="Your next four weeks. Tap a shift for details and support information." crumbs={[{ label: "My shifts" }]} />
      <div className="grid gap-8">
        {offers.length > 0 && (
          <section className="grid gap-3" aria-labelledby="offers">
            <h2 id="offers" className="font-semibold">
              Offers waiting for you ({offers.length})
            </h2>
            {offers.map((s) => card(s, true))}
          </section>
        )}
        <section className="grid gap-3" aria-labelledby="today">
          <h2 id="today" className="font-semibold">
            Today
          </h2>
          {todays.length ? todays.map((s) => card(s, s.assignmentStatus === "assigned")) : <p className="text-sm text-muted-foreground">No shifts today.</p>}
        </section>
        <section className="grid gap-3" aria-labelledby="upcoming">
          <h2 id="upcoming" className="font-semibold">
            Coming up
          </h2>
          {later.length ? (
            later.map((s) => card(s, s.assignmentStatus === "assigned"))
          ) : (
            <EmptyState icon={CalendarCheck} title="Nothing else rostered" description="New offers will appear here and in your notifications." />
          )}
        </section>
        {past.length > 0 && (
          <section className="grid gap-3" aria-labelledby="recent">
            <h2 id="recent" className="font-semibold text-muted-foreground">
              Last two weeks
            </h2>
            {past.map((s) => card(s))}
          </section>
        )}
      </div>
    </>
  );
}
