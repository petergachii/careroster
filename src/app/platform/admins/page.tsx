import type { Metadata } from "next";
import { requirePlatform, atLeast } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { PLATFORM_ROLE_HELP, PLATFORM_ROLE_LABELS, type PlatformRole } from "@/lib/platform-roles";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GrantRoleForm, RevokeRole } from "./admin-forms";

export const metadata: Metadata = { title: "Administrators" };

type Admin = {
  user_id: string;
  email: string;
  role: PlatformRole;
  granted_at: string;
  granted_by_email: string | null;
  grant_reason: string;
  revoked_at: string | null;
  mfa_factors: number;
  last_sign_in_at: string | null;
};

export default async function PlatformAdminsPage() {
  const access = await requirePlatform("platform_support_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_admins_list");
  if (error) throw new Error("Couldn't load platform administrators.");
  const admins = (data ?? []) as Admin[];
  const current = admins.filter((a) => !a.revoked_at);
  const past = admins.filter((a) => a.revoked_at);
  const superadmin = atLeast(access.role, "platform_superadmin");

  return (
    <>
      <PageHeader
        title="Platform administrators"
        description="People who can see across organisations. Platform roles can't be gained through sign-up, invitations or organisation roles, and every platform page needs an authenticator app."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-6 lg:col-span-2">
          <Table aria-label="Current platform administrators">
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>MFA</TableHead>
                <TableHead>Granted</TableHead>
                {superadmin && <TableHead className="sr-only">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {current.map((a) => (
                <TableRow key={a.user_id}>
                  <TableCell>
                    <div className="font-medium">{a.email}</div>
                    <div className="text-xs text-muted-foreground">Last sign-in {a.last_sign_in_at ? formatDate(a.last_sign_in_at) : "never"}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={a.role === "platform_superadmin" ? "default" : "secondary"}>{PLATFORM_ROLE_LABELS[a.role]}</Badge>
                  </TableCell>
                  <TableCell>{a.mfa_factors > 0 ? "Set up" : <span className="text-destructive">Not set up</span>}</TableCell>
                  <TableCell>
                    <div>{formatDate(a.granted_at)}</div>
                    <div className="text-xs text-muted-foreground">
                      by {a.granted_by_email ?? "operator"} · {a.grant_reason}
                    </div>
                  </TableCell>
                  {superadmin && (
                    <TableCell className="text-right">{a.user_id !== access.userId && <RevokeRole userId={a.user_id} email={a.email} />}</TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {past.length > 0 && (
            <details className="rounded-lg border bg-card p-4 text-sm">
              <summary className="cursor-pointer font-medium">Removed ({past.length})</summary>
              <ul className="mt-3 grid gap-2">
                {past.map((a) => (
                  <li key={a.user_id}>
                    {a.email}: {PLATFORM_ROLE_LABELS[a.role]}, removed {formatDate(a.revoked_at)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{superadmin ? "Grant a platform role" : "Platform roles"}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            {superadmin && <GrantRoleForm />}
            <dl className="grid gap-2">
              {(Object.keys(PLATFORM_ROLE_LABELS) as PlatformRole[]).map((r) => (
                <div key={r}>
                  <dt className="font-medium">{PLATFORM_ROLE_LABELS[r]}</dt>
                  <dd className="text-muted-foreground">{PLATFORM_ROLE_HELP[r]}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
