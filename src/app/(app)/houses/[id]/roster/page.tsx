import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { daysLabel, groupAssignments, shortTime, type HouseAssignment } from "@/lib/houses";
import { addDays, mondayOf, weekDays } from "@/lib/week";
import { formatShiftTime, fromLocal, toLocalParts } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChangePattern, EndPattern, ExtendPattern } from "./pattern-actions";
import { PatternForm } from "./pattern-form";

export const metadata: Metadata = { title: "House roster" };

type ShiftRow = {
  id: string;
  title: string;
  status: string;
  starts_at: string;
  ends_at: string;
  required_workers: number;
  recurrence_id: string | null;
  shift_assignments: { status: string; employees: { first_name: string; last_name: string } | null }[];
};
type PatternRow = {
  id: string;
  title: string | null;
  frequency: string;
  by_weekday: number[];
  starts_on: string;
  ends_on: string;
  start_time: string;
  end_time: string;
  required_workers: number | null;
  employee_id: string | null;
  ended_at: string | null;
  ended_reason: string | null;
  employees: { first_name: string; last_name: string } | null;
};

export default async function HouseRosterPage({ params, searchParams }: PageProps<"/houses/[id]/roster">) {
  const { id } = await params;
  const sp = await searchParams;
  const session = await requireOrgSession();
  const { organisationId, timezone, locationIds } = session.active;
  if (!can(session.active, "shifts.view_all")) redirect(`/houses/${id}`);
  if (locationIds !== null && !locationIds.includes(id)) notFound();
  const canManage = can(session.active, "shifts.manage");
  const canAllocate = can(session.active, "shifts.allocate");
  const canOverride = can(session.active, "shifts.override_conflicts");
  const today = todayIn(timezone);
  const week = mondayOf(typeof sp.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? sp.week : today);
  const days = weekDays(week);
  const from = fromLocal(`${week}T00:00:00`, timezone).toISOString();
  const to = fromLocal(`${addDays(week, 7)}T00:00:00`, timezone).toISOString();

  const supabase = await createClient();
  const [{ data: house }, { data: shifts }, { data: patterns }, { data: team }, { data: emps }, { data: types }] = await Promise.all([
    supabase.from("service_locations").select("id, name").eq("id", id).eq("organisation_id", organisationId).maybeSingle(),
    supabase
      .from("shifts")
      .select("id, title, status, starts_at, ends_at, required_workers, recurrence_id, shift_assignments(status, employees(first_name, last_name))")
      .eq("service_location_id", id)
      .gte("starts_at", from)
      .lt("starts_at", to)
      .order("starts_at"),
    supabase
      .from("shift_recurrences")
      .select("id, title, frequency, by_weekday, starts_on, ends_on, start_time, end_time, required_workers, employee_id, ended_at, ended_reason, employees(first_name, last_name)")
      .eq("location_id", id)
      .order("ended_at", { ascending: true, nullsFirst: true })
      .order("starts_on"),
    supabase.from("house_assignments").select("employee_id, assignment_type, team_role, starts_on, ends_on, employees(first_name, last_name)").eq("location_id", id),
    supabase.from("employees").select("id, first_name, last_name").eq("organisation_id", organisationId).neq("status", "inactive").order("first_name"),
    supabase.from("support_types").select("id, name").eq("organisation_id", organisationId).eq("active", true).order("sort_order"),
  ]);
  if (!house) notFound();

  const current = groupAssignments((team ?? []) as unknown as (HouseAssignment & { employees: { first_name: string; last_name: string } | null })[], today).current;
  const teamIds = new Set(current.map((a) => a.employee_id));
  const allEmployees = (emps ?? []).map((e) => ({ id: e.id as string, name: `${e.first_name} ${e.last_name}` }));
  const teamOptions = allEmployees.filter((e) => teamIds.has(e.id));
  const otherOptions = allEmployees.filter((e) => !teamIds.has(e.id));
  const rows = (shifts ?? []) as unknown as ShiftRow[];
  const pats = (patterns ?? []) as unknown as PatternRow[];
  const live = (s: ShiftRow) => s.shift_assignments.filter((a) => ["assigned", "accepted"].includes(a.status));
  const name = (e: { first_name: string; last_name: string } | null) => (e ? `${e.first_name} ${e.last_name}` : "Worker");

  // Opened from a shift: "change this and future shifts".
  let changeFrom: { pattern: PatternRow; shift: { id: string; label: string } } | null = null;
  if (typeof sp.change === "string" && /^[0-9a-f-]{36}$/.test(sp.change)) {
    const { data: s } = await supabase.from("shifts").select("id, starts_at, ends_at, recurrence_id").eq("id", sp.change).maybeSingle();
    const pattern = pats.find((p) => p.id === s?.recurrence_id);
    if (s && pattern) changeFrom = { pattern, shift: { id: s.id, label: formatShiftTime(s.starts_at, s.ends_at, timezone).day } };
  }

  return (
    <>
      <PageHeader
        title={`${house.name} roster`}
        description="Shifts here are ordinary CareRoster shifts: allocation, conflicts, attendance and notifications work as everywhere else."
        crumbs={[{ label: "Houses", href: "/houses" }, { label: house.name, href: `/houses/${id}` }, { label: "Roster" }]}
        actions={
          canManage && (
            <Button asChild variant="outline">
              <Link href={`/roster/shifts/new?location=${id}`}>
                <Plus /> Single shift
              </Link>
            </Button>
          )
        }
      />

      <Card className="mb-6">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Week of {formatDate(week)}</CardTitle>
          <div className="flex gap-1">
            <Button asChild variant="outline" size="sm">
              <Link href={`/houses/${id}/roster?week=${addDays(week, -7)}`} aria-label="Previous week">
                <ChevronLeft />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/houses/${id}/roster`}>This week</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/houses/${id}/roster?week=${addDays(week, 7)}`} aria-label="Next week">
                <ChevronRight />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 lg:grid-cols-7">
            {days.map((d) => {
              const dayShifts = rows.filter((s) => toLocalParts(s.starts_at, timezone).date === d);
              const label = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
              return (
                <section key={d} aria-label={label} className={`grid content-start gap-2 rounded-lg border p-2 ${d === today ? "border-primary" : ""}`}>
                  <h3 className="text-sm font-medium">{label}</h3>
                  {dayShifts.length === 0 && <p className="text-xs text-muted-foreground">No shifts</p>}
                  {dayShifts.map((s) => {
                    const workers = live(s);
                    const unfilled = s.status !== "cancelled" && workers.length < s.required_workers;
                    return (
                      <Link
                        key={s.id}
                        href={`/roster/shifts/${s.id}`}
                        className={`grid gap-0.5 rounded-md border p-2 text-xs hover:border-primary/60 ${s.status === "cancelled" ? "opacity-60 line-through" : ""} ${unfilled ? "border-destructive/50 bg-destructive/5" : ""}`}
                      >
                        <span className="font-medium tabular-nums">
                          {toLocalParts(s.starts_at, timezone).time}–{toLocalParts(s.ends_at, timezone).time}
                        </span>
                        <span>{s.title}</span>
                        <span className="text-muted-foreground">{workers.length ? workers.map((a) => name(a.employees)).join(", ") : "Nobody yet"}</span>
                        {unfilled ? <StatusBadge tone="danger">Unfilled</StatusBadge> : s.status === "cancelled" && <StatusBadge value="cancelled" />}
                      </Link>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recurring patterns</CardTitle>
          <CardDescription>
            Each pattern creates ordinary shifts between two dates (never open-ended). Change one shift from the shift itself; change this and future
            shifts or the whole pattern here.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {canManage && (
            <PatternForm
              locationId={id}
              team={canAllocate ? teamOptions : []}
              others={canAllocate ? otherOptions : []}
              supportTypes={(types ?? []).map((t) => ({ id: t.id as string, name: t.name as string }))}
              today={today}
              canOverride={canOverride}
              timeZone={timezone}
            />
          )}
          {changeFrom && canManage && (
            <ChangePattern
              locationId={id}
              pattern={changeFrom.pattern}
              workers={canAllocate ? allEmployees : []}
              canOverride={canOverride}
              fromShift={changeFrom.shift}
              defaultScope={sp.scope === "all" ? "all" : "future"}
              today={today}
              startOpen
            />
          )}
          {pats.length === 0 ? (
            <p className="text-sm text-muted-foreground">No patterns yet.</p>
          ) : (
            <ul className="grid gap-2">
              {pats.map((p) => (
                <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm ${p.ended_at ? "opacity-70" : ""}`}>
                  <div className="grid gap-0.5">
                    <span className="font-medium">
                      {p.title ?? "Shift"} · {p.employees ? name(p.employees) : "Open"}
                      {p.ended_at && (
                        <>
                          {" "}
                          <StatusBadge tone="neutral">Ended</StatusBadge>
                        </>
                      )}
                    </span>
                    <span className="text-muted-foreground">
                      {p.frequency === "daily" ? "Every day" : `${p.frequency === "fortnightly" ? "Every second week, " : ""}${daysLabel(p.by_weekday)}`} ·{" "}
                      {shortTime(p.start_time)}–{shortTime(p.end_time)} · {formatDate(p.starts_on)} to {formatDate(p.ends_on)}
                      {p.ended_reason && ` · ${p.ended_reason}`}
                    </span>
                  </div>
                  {canManage && !p.ended_at && p.ends_on >= today && (
                    <div className="flex flex-wrap gap-1">
                      <ChangePattern locationId={id} pattern={p} workers={canAllocate ? allEmployees : []} canOverride={canOverride} today={today} />
                      <ExtendPattern locationId={id} pattern={p} today={today} />
                      <EndPattern locationId={id} pattern={p} today={today} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
