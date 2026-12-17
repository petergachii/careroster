import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertSettingsForm, RecipientsForm, type AlertSettings, type Candidate, type Recipient } from "./forms";

export const metadata: Metadata = { title: "Rostering alerts" };

const DEFAULTS: AlertSettings = {
  critical_window_hours: 24,
  critical_response_minutes: 10,
  high_response_minutes: 30,
  management_repeat_minutes: 30,
  phone_threshold_hours: 2,
  rostering_phone: null,
};

export default async function RosteringAlertsPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "settings.manage")) redirect("/settings");
  const { organisationId } = session.active;
  const supabase = await createClient();
  const [{ data: candidates, error }, { data: recipients }, { data: settings }, { data: locations }] = await Promise.all([
    supabase.rpc("rostering_candidates", { p_org: organisationId }),
    supabase.from("rostering_recipients").select("user_id, tier, location_id").eq("organisation_id", organisationId).order("position"),
    supabase.from("rostering_alert_settings").select("*").eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("service_locations").select("id, name").eq("organisation_id", organisationId).eq("active", true).order("name"),
  ]);
  if (error) throw new Error("Couldn't load rostering alerts.");

  return (
    <>
      <PageHeader
        title="Rostering alerts"
        description="When a worker can't attend, or is taken off a shift that starts soon, these people are alerted in turn until someone takes it on."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Rostering alerts" }]}
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Who is alerted</CardTitle>
            <CardDescription>Only people whose role can allocate workers are listed (management can also be people who can view the roster).</CardDescription>
          </CardHeader>
          <CardContent>
            <RecipientsForm candidates={(candidates ?? []) as Candidate[]} locations={locations ?? []} initial={(recipients ?? []) as Recipient[]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Timings</CardTitle>
          </CardHeader>
          <CardContent>
            <AlertSettingsForm initial={{ ...DEFAULTS, ...((settings ?? {}) as Partial<AlertSettings>) }} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
