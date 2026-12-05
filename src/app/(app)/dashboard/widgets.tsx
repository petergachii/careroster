import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, CheckCircle2, ChevronRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ShiftCard } from "@/components/shift-card";
import { ConflictList } from "@/components/conflict-list";
import { StatusBadge } from "@/components/status-badge";
import { formatDateTime } from "@/lib/format";
import { formatShiftTime } from "@/lib/tz";
import type { Activity, ConflictRow, ShiftSummary, WorkforceToday } from "./data";

export function Stat({ label, value, icon: Icon, href, tone }: { label: string; value: number; icon: LucideIcon; href?: string; tone?: "warning" | "danger" }) {
  const body = (
    <Card className="gap-1 py-4 transition-colors hover:bg-muted/30">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardDescription>{label}</CardDescription>
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      </CardHeader>
      <CardContent className={`px-4 text-3xl font-semibold tabular-nums ${value && tone === "warning" ? "text-[oklch(0.55_0.13_60)]" : value && tone === "danger" ? "text-destructive" : ""}`}>
        {value}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Panel({ id, title, description, href, linkLabel = "View all", children }: { id?: string; title: string; description?: string; href?: string; linkLabel?: string; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-20 gap-4">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="grid gap-1">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {href && (
          <Link href={href} className="flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
            {linkLabel} <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function ShiftList({ shifts, timezone, empty, max = 6, hrefBase = "/roster/shifts" }: { shifts: ShiftSummary[]; timezone: string; empty: string; max?: number; hrefBase?: string }) {
  if (!shifts.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="grid gap-2">
      {shifts.slice(0, max).map((s) => (
        <ShiftCard
          key={s.id}
          href={`${hrefBase}/${s.id}`}
          title={s.title}
          startsAt={s.startsAt}
          endsAt={s.endsAt}
          timezone={timezone}
          status={s.status}
          participants={s.participants}
          workers={hrefBase === "/roster/shifts" ? s.workers : undefined}
          location={s.location}
        />
      ))}
      {shifts.length > max && <p className="text-sm text-muted-foreground">and {shifts.length - max} more</p>}
    </div>
  );
}

export function WorkforcePanel({ data }: { data: WorkforceToday }) {
  return (
    <div className="grid gap-4 text-sm">
      <p className="text-muted-foreground">
        {data.available.length} of {data.total} active workers have availability today
        {data.away.length > 0 && `, ${data.away.length} away`}
        {data.noAvailability > 0 && `, ${data.noAvailability} with no availability recorded`}.
      </p>
      {data.available.length > 0 && (
        <ul className="grid gap-1.5">
          {data.available.slice(0, 8).map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-2">
              <Link href={`/employees/${w.id}`} className="text-primary hover:underline">
                {w.name}
              </Link>
              <span className="flex items-center gap-2 text-muted-foreground">
                {w.hours}
                {w.rostered ? <StatusBadge tone="info">Rostered</StatusBadge> : <StatusBadge tone="success">Free</StatusBadge>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.away.length > 0 && (
        <div className="text-muted-foreground">
          Away: {data.away.map((a) => `${a.name}${a.kind === "leave" ? " (leave)" : ""}`).join(", ")}
        </div>
      )}
    </div>
  );
}

export function ConflictsPanel({ rows, timezone }: { rows: ConflictRow[]; timezone: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No conflicts in the next two weeks.</p>;
  return (
    <ul className="grid gap-3">
      {rows.slice(0, 6).map((r, i) => (
        <li key={i} className="grid gap-1 rounded-lg border p-3">
          <Link href={`/roster/shifts/${r.shift_id}`} className="text-sm font-medium text-primary hover:underline">
            {r.title} · {formatShiftTime(r.starts_at, r.starts_at, timezone).day} · {r.employee_name}
          </Link>
          <ConflictList conflicts={r.conflicts} />
        </li>
      ))}
    </ul>
  );
}

const ENTITY: Record<string, string> = {
  shifts: "a shift",
  shift_assignments: "a shift allocation",
  participants: "a participant",
  participant_sensitive_info: "participant support information",
  employees: "an employee",
  organisation_memberships: "a user's access",
  organisations: "organisation details",
  invitations: "an invitation",
  employee_unavailability: "leave / unavailability",
};
const HREF: Record<string, string> = { shifts: "/roster/shifts/", participants: "/participants/", participant_sensitive_info: "/participants/", employees: "/employees/" };
const VERB: Record<string, string> = { insert: "created", update: "updated", delete: "deleted" };

export function ActivityPanel({ rows, timezone }: { rows: Activity[]; timezone: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ul className="grid gap-3 text-sm">
      {rows.map((a) => {
        const what = ENTITY[a.entityType] ?? a.entityType;
        const href = a.entityId && HREF[a.entityType] ? `${HREF[a.entityType]}${a.entityId}` : null;
        const fields = a.fields.filter((f) => !["updated_by", "updated_at"].includes(f)).slice(0, 3);
        return (
          <li key={a.id} className="grid gap-0.5">
            <span>
              <strong className="font-medium">{a.actor}</strong> {VERB[a.action] ?? a.action}{" "}
              {href ? (
                <Link href={href} className="text-primary hover:underline">
                  {what}
                </Link>
              ) : (
                what
              )}
              {fields.length > 0 && <span className="text-muted-foreground"> ({fields.join(", ").replaceAll("_", " ")})</span>}
            </span>
            {a.reason && <span className="text-muted-foreground">Reason: {a.reason}</span>}
            <span className="text-xs text-muted-foreground">{formatDateTime(a.at, timezone)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export type AttentionItem = { key: string; label: string; count: number; href: string; tone: "danger" | "warning" };

/**
 * What needs a coordinator now, most urgent first. Only items with something
 * to do are shown, so a quiet day reads as quiet instead of a wall of zeros.
 */
export function NeedsAttention({ items }: { items: AttentionItem[] }) {
  const open = items.filter((i) => i.count > 0).sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "danger" ? -1 : 1));
  return (
    <section aria-labelledby="attention-heading" className="grid gap-3">
      <h2 id="attention-heading" className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        Needs attention
      </h2>
      {open.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm">
          <CheckCircle2 className="size-4 text-success" aria-hidden /> Nothing needs attention right now.
        </p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {open.map((i) => (
            <li key={i.key}>
              <Link
                href={i.href}
                className={`flex min-h-12 items-center gap-3 rounded-lg border px-4 py-3 text-sm transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none ${
                  i.tone === "danger" ? "border-destructive/30 bg-destructive/5 hover:bg-destructive/10" : "border-warning/40 bg-warning/10 hover:bg-warning/15"
                }`}
              >
                <span className={`text-2xl font-semibold tabular-nums ${i.tone === "danger" ? "text-destructive" : "text-[oklch(0.45_0.12_60)]"}`}>{i.count}</span>
                <span className="font-medium">{i.label}</span>
                <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
