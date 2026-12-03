import type { Metadata } from "next";
import Link from "next/link";
import { CalendarOff } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { toLocalParts } from "@/lib/tz";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TimeAway, WeeklyAvailability } from "./availability-editor";
import { loadAvailability } from "./data";
import { LeaveReview } from "./leave-review";

export const metadata: Metadata = { title: "Availability" };

export default async function AvailabilityPage() {
  const session = await requireOrgSession();
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();

  const { data: me } = await supabase
    .from("employees")
    .select("id")
    .eq("organisation_id", organisationId)
    .eq("user_id", session.userId)
    .neq("status", "inactive")
    .maybeSingle();
  const mine = me ? await loadAvailability(me.id, timezone) : null;

  const canApprove = can(session.active, "leave.approve");
  const { data: pending } = canApprove
    ? await supabase
        .from("employee_unavailability")
        .select("id, starts_at, ends_at, reason, employees(id, first_name, last_name)")
        .eq("organisation_id", organisationId)
        .eq("kind", "leave")
        .eq("status", "pending")
        .order("starts_at")
    : { data: [] };

  type E = { id: string; first_name: string; last_name: string };
  const requests = (pending ?? []).map((r: Record<string, unknown>) => {
    const e = (Array.isArray(r.employees) ? r.employees[0] : r.employees) as E;
    return {
      id: r.id as string,
      employeeId: e.id,
      name: `${e.first_name} ${e.last_name}`,
      from: formatDate(toLocalParts(r.starts_at as string, timezone).date),
      to: formatDate(toLocalParts(new Date(new Date(r.ends_at as string).getTime() - 1000), timezone).date),
      reason: (r.reason as string | null) ?? null,
    };
  });

  return (
    <>
      <PageHeader
        title="Availability"
        description={mine ? "When you can work, and time you're away. Coordinators see this when rostering." : undefined}
        crumbs={[{ label: "Availability" }]}
      />
      <div className="grid gap-6">
        {canApprove && (
          <Card>
            <CardHeader>
              <CardTitle>Leave requests awaiting approval</CardTitle>
              <CardDescription>Each worker&apos;s availability is on their employee page.</CardDescription>
            </CardHeader>
            <CardContent>
              {requests.length === 0 ? <p className="text-sm text-muted-foreground">No pending requests.</p> : <LeaveReview requests={requests} />}
            </CardContent>
          </Card>
        )}

        {mine && me ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Weekly availability</CardTitle>
              </CardHeader>
              <CardContent>
                <WeeklyAvailability employeeId={me.id} data={mine} canEdit />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Leave and unavailable dates</CardTitle>
              </CardHeader>
              <CardContent>
                <TimeAway employeeId={me.id} data={mine} canEdit canRemoveApproved={canApprove} />
              </CardContent>
            </Card>
          </div>
        ) : (
          !canApprove && (
            <EmptyState
              icon={CalendarOff}
              title="Your login isn't linked to an employee record"
              description="Ask your administrator to send you an invitation from your employee record."
            />
          )
        )}
        {!mine && canApprove && (
          <p className="text-sm text-muted-foreground">
            To record availability for a worker, open their page in <Link href="/employees" className="text-primary hover:underline">Employees</Link>.
          </p>
        )}
      </div>
    </>
  );
}
