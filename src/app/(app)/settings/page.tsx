import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck, DatabaseZap, FileBadge, FileText, ListChecks, MapPin, ShieldCheck, Users, KeyRound } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can, canAny, type Permission } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { SETTINGS_PERMISSIONS } from "@/components/app-shell/nav";
import { logoUrl } from "@/lib/env";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OrganisationSettingsForm } from "./organisation-settings-form";
import { LogoUploader } from "./logo-uploader";
import { AttendanceLocationSetting } from "./attendance-setting";

export const metadata: Metadata = { title: "Organisation settings" };

const LINKS: { href: string; label: string; icon: typeof Users; permission: Permission[] }[] = [
  { href: "/settings/users", label: "Users and invitations", icon: Users, permission: ["users.manage"] },
  { href: "/settings/roles", label: "Roles and permissions", icon: ShieldCheck, permission: ["roles.manage"] },
  { href: "/settings/security", label: "Sign-in security", icon: KeyRound, permission: ["users.manage"] },
  { href: "/settings/support-types", label: "Support types", icon: ListChecks, permission: ["settings.manage"] },
  { href: "/settings/checklists", label: "Checklists", icon: ClipboardCheck, permission: ["checklists.manage"] },
  { href: "/settings/notes", label: "Progress notes", icon: FileText, permission: ["settings.manage"] },
  { href: "/settings/locations", label: "Locations", icon: MapPin, permission: ["settings.manage"] },
  { href: "/settings/documents", label: "Document categories", icon: FileBadge, permission: ["documents.configure"] },
  { href: "/settings/migration", label: "Migration Centre", icon: DatabaseZap, permission: ["data.import"] },
  { href: "/settings/platform-access", label: "Platform support access", icon: ShieldCheck, permission: ["audit.view", "users.manage"] },
];

export default async function SettingsPage() {
  const session = await requireOrgSession();
  if (!canAny(session.active, SETTINGS_PERMISSIONS)) redirect("/dashboard");
  const canEditOrg = can(session.active, "organisation.update");
  const canConfigure = can(session.active, "settings.manage");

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
            {LINKS.filter((l) => canAny(session.active, l.permission)).map(({ href, label, icon: Icon }) => (
              <Button key={href} asChild variant="outline">
                <Link href={href}>
                  <Icon /> {label}
                </Link>
              </Button>
            ))}
          </div>
        }
      />
      {!canEditOrg && !canConfigure && (
        <p className="text-sm text-muted-foreground">Choose a section above. Your role does not include editing the organisation details.</p>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {canEditOrg && (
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
        )}
        {canEditOrg && (
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Logo</CardTitle>
            <CardDescription>PNG, JPG or WebP, up to 1 MB.</CardDescription>
          </CardHeader>
          <CardContent>
            <LogoUploader organisationId={session.active.organisationId} currentUrl={logoUrl(org.logo_path)} />
          </CardContent>
        </Card>
        )}
        {canConfigure && (
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Attendance</CardTitle>
            <CardDescription>Workers clock in and out on their phone. Times are taken from the server, not the device.</CardDescription>
          </CardHeader>
          <CardContent>
            <AttendanceLocationSetting enabled={org.attendance_location_enabled} />
          </CardContent>
        </Card>
        )}
      </div>
    </>
  );
}
