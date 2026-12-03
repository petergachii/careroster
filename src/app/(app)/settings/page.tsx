import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck, FileText, ListChecks, MapPin, Users } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { logoUrl } from "@/lib/env";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OrganisationSettingsForm } from "./organisation-settings-form";
import { LogoUploader } from "./logo-uploader";
import { AttendanceLocationSetting } from "./attendance-setting";

export const metadata: Metadata = { title: "Organisation settings" };

export default async function SettingsPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "organisation.update")) redirect("/dashboard");

  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organisations")
    .select("legal_name, trading_name, abn, business_email, phone, address_line1, address_line2, suburb, state, postcode, timezone, logo_path, attendance_location_enabled")
    .eq("id", session.active.organisationId)
    .single();
  if (!org) redirect("/dashboard");

  return (
    <>
      <PageHeader
        title="Organisation settings"
        crumbs={[{ label: "Settings" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/settings/users">
                <Users /> Users and invitations
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/support-types">
                <ListChecks /> Support types
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/checklists">
                <ClipboardCheck /> Checklists
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/notes">
                <FileText /> Progress notes
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/locations">
                <MapPin /> Locations
              </Link>
            </Button>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
            <CardDescription>Shown on rosters and documents. Changing the time zone changes how every shift time is displayed.</CardDescription>
          </CardHeader>
          <CardContent>
            <OrganisationSettingsForm
              defaultValues={{
                ...org,
                trading_name: org.trading_name ?? "",
                address_line2: org.address_line2 ?? "",
              }}
            />
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Logo</CardTitle>
            <CardDescription>PNG, JPG or WebP, up to 1 MB.</CardDescription>
          </CardHeader>
          <CardContent>
            <LogoUploader organisationId={session.active.organisationId} currentUrl={logoUrl(org.logo_path)} />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Attendance</CardTitle>
            <CardDescription>Workers clock in and out on their phone. Times are taken from the server, not the device.</CardDescription>
          </CardHeader>
          <CardContent>
            <AttendanceLocationSetting enabled={org.attendance_location_enabled} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
