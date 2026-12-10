import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { toLocalParts } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PasskeyPolicyForm } from "./policy-form";
import { ResetPasskey } from "./reset-passkey";

export const metadata: Metadata = { title: "Sign-in security" };

type Coverage = {
  user_id: string;
  full_name: string;
  role_name: string;
  passkeys: number;
  has_totp: boolean;
  last_passkey_use: string | null;
  privileged: boolean;
  open_recovery: boolean;
};

export default async function SecuritySettingsPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "users.manage")) redirect("/settings");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const [{ data: policy }, { data: coverage, error }] = await Promise.all([
    supabase.from("organisation_security").select("passkey_everyone_from, passkey_privileged_from").eq("organisation_id", organisationId).maybeSingle(),
    supabase.rpc("org_passkey_coverage", { p_org: organisationId }),
  ]);
  if (error) throw new Error("Couldn't load sign-in security.");
  const rows = (coverage ?? []) as Coverage[];
  const covered = rows.filter((r) => r.passkeys > 0).length;
  const day = (v: string | null | undefined) => (v ? toLocalParts(v, timezone).date : "");
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }) : "Never");

  return (
    <>
      <PageHeader
        title="Sign-in security"
        description="Everyone signs in with their password, then confirms with a passkey (Face ID, Touch ID, Windows Hello, a device PIN or a security key). Choose when passkeys become required. Biometric checks happen on each person's device; CareRoster never receives them."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Sign-in security" }]}
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">When passkeys are required</CardTitle>
          </CardHeader>
          <CardContent>
            <PasskeyPolicyForm everyone={day(policy?.passkey_everyone_from)} privileged={day(policy?.passkey_privileged_from)} timezone={timezone} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Passkey coverage · {covered} of {rows.length} people
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Person</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Passkeys</TableHead>
                  <TableHead>Last passkey use</TableHead>
                  <TableHead className="text-right">Lost device</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.user_id}>
                    <TableCell className="font-medium">
                      {r.full_name}
                      {r.user_id === session.userId && <span className="text-muted-foreground"> (you)</span>}
                    </TableCell>
                    <TableCell>
                      {r.role_name}
                      {r.privileged && (
                        <Badge variant="outline" className="ml-2">
                          High access
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {r.passkeys > 0 ? r.passkeys : <Badge variant="secondary">None yet</Badge>}
                      {r.open_recovery && <span className="ml-2 text-xs text-muted-foreground">Reset, waiting for a new passkey</span>}
                    </TableCell>
                    <TableCell>{when(r.last_passkey_use)}</TableCell>
                    <TableCell className="text-right">
                      {r.user_id !== session.userId && (r.passkeys > 0 || r.has_totp) && <ResetPasskey userId={r.user_id} name={r.full_name} hasTotp={r.has_totp} />}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">
              Resetting removes the person&apos;s passkeys and signs them out everywhere; it doesn&apos;t give anyone access. They sign in with their password and add a
              new passkey. Resets are recorded in the audit log and the person is notified. You can&apos;t reset your own; ask another administrator.
            </p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
