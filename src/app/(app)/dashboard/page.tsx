import type { Metadata } from "next";
import { CalendarDays, ShieldCheck, UserRound, Users } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can, ROLE_LABELS } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Stage 1 dashboard: live counts from the database (RLS-scoped).
 * The full role-specific dashboards arrive in Stage 4.
 */
export default async function DashboardPage() {
  const session = await requireOrgSession();
  const { organisationId, role, organisationName, timezone } = session.active;
  const supabase = await createClient();

  const count = async (table: "participants" | "employees" | "shifts", filter?: [string, string]) => {
    let q = supabase.from(table).select("id", { count: "exact", head: true }).eq("organisation_id", organisationId);
    if (filter) q = q.eq(filter[0], filter[1]);
    const { count } = await q;
    return count ?? 0;
  };

  const isManager = can(role, "shifts.view_all");
  const [participants, employees, shifts] = isManager
    ? await Promise.all([count("participants", ["status", "active"]), count("employees", ["status", "active"]), count("shifts")])
    : [null, null, await count("shifts")];

  const stats = [
    participants !== null && { label: "Active participants", value: participants, icon: UserRound },
    employees !== null && { label: "Active employees", value: employees, icon: Users },
    { label: isManager ? "Shifts on record" : "Your shifts", value: shifts, icon: CalendarDays },
  ].filter(Boolean) as { label: string; value: number; icon: typeof Users }[];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {session.fullName.split(" ")[0]}</h1>
        <Badge variant="secondary">{ROLE_LABELS[role]}</Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="gap-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardDescription>{label}</CardDescription>
              <Icon className="size-4 text-muted-foreground" aria-hidden />
            </CardHeader>
            <CardContent className="text-3xl font-semibold tabular-nums">{value}</CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-primary" aria-hidden /> {organisationName}
          </CardTitle>
          <CardDescription>
            Rosters use {timezone.replace("Australia/", "").replace("_", " ")} time. Data in this organisation is isolated
            from every other provider at the database level.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
