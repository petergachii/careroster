import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getMyEmployee } from "@/lib/auth/employee";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { outstandingNotes } from "@/lib/notes/data";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Progress notes" };

type Row = {
  id: string;
  status: "draft" | "submitted" | "returned" | "approved";
  submitted_at: string | null;
  updated_at: string;
  version: number;
  shift_id: string;
  shifts: { title: string; starts_at: string } | null;
  participants: { first_name: string; last_name: string; preferred_name: string | null } | null;
  employees: { first_name: string; last_name: string } | null;
};
const TEXT = { draft: "Draft", submitted: "Awaiting review", returned: "Returned", approved: "Approved" } as const;
const TONE = { draft: "neutral", submitted: "info", returned: "warning", approved: "success" } as const;

function NoteList({ rows, timezone, showWorker, empty }: { rows: Row[]; timezone: string; showWorker: boolean; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-3 text-sm">
      {rows.map((n) => (
        <li key={n.id} className="flex flex-wrap items-start justify-between gap-2 border-b pb-3 last:border-0">
          <div>
            <Link href={`/notes/${n.id}`} className="font-medium hover:underline">
              {n.participants ? `${n.participants.preferred_name || n.participants.first_name} ${n.participants.last_name}` : "Participant"} — {n.shifts?.title ?? "Shift"}
            </Link>
            <div className="text-muted-foreground">
              {n.shifts && formatDateTime(n.shifts.starts_at, timezone)}
              {showWorker && n.employees && ` · ${n.employees.first_name} ${n.employees.last_name}`}
              {n.version > 1 && " · amended"}
            </div>
          </div>
          <StatusBadge tone={TONE[n.status]}>{TEXT[n.status]}</StatusBadge>
        </li>
      ))}
    </ul>
  );
}

export default async function NotesPage() {
  const session = await requireOrgSession();
  const { organisationId, timezone } = session.active;
  const manager = can(session.active, "notes.view_all");
  const supabase = await createClient();
  const select = "id, status, submitted_at, updated_at, version, shift_id, shifts(title, starts_at), participants(first_name, last_name, preferred_name), employees(first_name, last_name)";

  if (manager) {
    const [{ data: waiting }, { data: returned }, { data: recent }] = await Promise.all([
      supabase.from("progress_notes").select(select).eq("organisation_id", organisationId).eq("status", "submitted").order("submitted_at").limit(100),
      supabase.from("progress_notes").select(select).eq("organisation_id", organisationId).eq("status", "returned").order("updated_at", { ascending: false }).limit(50),
      supabase.from("progress_notes").select(select).eq("organisation_id", organisationId).eq("status", "approved").order("updated_at", { ascending: false }).limit(20),
    ]);
    return (
      <>
        <PageHeader title="Progress notes" crumbs={[{ label: "Progress notes" }]} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Awaiting review ({(waiting ?? []).length})</CardTitle>
              <CardDescription>Oldest first. Approve, or return with a question.</CardDescription>
            </CardHeader>
            <CardContent>
              <NoteList rows={(waiting ?? []) as unknown as Row[]} timezone={timezone} showWorker empty="Nothing waiting for review." />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Returned to workers</CardTitle>
            </CardHeader>
            <CardContent>
              <NoteList rows={(returned ?? []) as unknown as Row[]} timezone={timezone} showWorker empty="None." />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Recently approved</CardTitle>
            </CardHeader>
            <CardContent>
              <NoteList rows={(recent ?? []) as unknown as Row[]} timezone={timezone} showWorker empty="None yet." />
            </CardContent>
          </Card>
        </div>
      </>
    );
  }

  const me = await getMyEmployee(organisationId, session.userId);
  if (!me) {
    return (
      <>
        <PageHeader title="Progress notes" crumbs={[{ label: "Progress notes" }]} />
        <EmptyState icon={FileText} title="No employee record" description="Your login isn't linked to an employee record yet." />
      </>
    );
  }
  const [{ data: mine }, outstanding] = await Promise.all([
    supabase.from("progress_notes").select(select).eq("employee_id", me.id).order("updated_at", { ascending: false }).limit(100),
    outstandingNotes(me.id),
  ]);
  const rows = (mine ?? []) as unknown as Row[];
  const todo = outstanding.filter((o) => o.status !== "draft" && o.status !== "returned");
  return (
    <>
      <PageHeader title="Progress notes" crumbs={[{ label: "Progress notes" }]} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>To write ({todo.length})</CardTitle>
            <CardDescription>Shifts in the last 14 days without a note.</CardDescription>
          </CardHeader>
          <CardContent>
            {todo.length ? (
              <ul className="grid gap-2 text-sm">
                {todo.map((o) => (
                  <li key={`${o.shiftId}-${o.participant}`}>
                    <Link href={`/my-shifts/${o.shiftId}`} className="font-medium hover:underline">
                      {o.participant} — {o.title}
                    </Link>
                    <span className="block text-muted-foreground">{formatDateTime(o.startsAt, timezone)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">You&apos;re up to date.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Needs your attention</CardTitle>
          </CardHeader>
          <CardContent>
            <NoteList rows={rows.filter((r) => r.status === "draft" || r.status === "returned")} timezone={timezone} showWorker={false} empty="No drafts or returned notes." />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Submitted</CardTitle>
          </CardHeader>
          <CardContent>
            <NoteList rows={rows.filter((r) => r.status === "submitted" || r.status === "approved")} timezone={timezone} showWorker={false} empty="None yet." />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
