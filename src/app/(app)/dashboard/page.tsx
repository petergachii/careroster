import type { Metadata } from "next";
import { requireOrgSession } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { formatShiftTime } from "@/lib/tz";
import { Badge } from "@/components/ui/badge";
import { ManagerDashboard } from "./manager-dashboard";
import { WorkerDashboard } from "./worker-dashboard";

export const metadata: Metadata = { title: "Dashboard" };

/** Role-specific dashboards. All figures are live queries scoped by RLS. */
export default async function DashboardPage() {
  const session = await requireOrgSession();
  const { organisationId, role, timezone } = session.active;
  const firstName = session.fullName.split(" ")[0];
  const now = new Date().toISOString();

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Welcome, {firstName}</h1>
          <p className="text-sm text-muted-foreground">{formatShiftTime(now, now, timezone).day}</p>
        </div>
        <Badge variant="secondary">{ROLE_LABELS[role]}</Badge>
      </div>
      {role === "support_worker" ? (
        <WorkerDashboard orgId={organisationId} userId={session.userId} timezone={timezone} />
      ) : (
        <ManagerDashboard orgId={organisationId} timezone={timezone} isAdmin={role === "administrator"} />
      )}
    </div>
  );
}
