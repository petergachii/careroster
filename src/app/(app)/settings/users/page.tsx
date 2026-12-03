import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can, isRole, ROLE_LABELS } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InviteForm } from "./invite-form";
import { MemberActions, RevokeInvitationButton } from "./member-actions";

export const metadata: Metadata = { title: "Users" };

type Member = { membership_id: string; user_id: string; full_name: string | null; email: string; role: string; status: string };

export default async function UsersPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "users.manage")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();

  const [{ data: members }, { data: invites }] = await Promise.all([
    supabase.rpc("list_members", { p_org: organisationId }),
    supabase
      .from("invitations")
      .select("id, email, role, created_at, expires_at")
      .eq("organisation_id", organisationId)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }),
  ]);

  return (
    <>
      <PageHeader
        title="Users and invitations"
        description="People who can sign in to this organisation, and their roles."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Users" }]}
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Invite someone</CardTitle>
            <CardDescription>
              To give a support worker access to their own shifts, invite them from their employee record instead, so their
              login is linked to it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InviteForm />
          </CardContent>
        </Card>

        {invites && invites.length > 0 && (
          <section className="grid gap-3">
            <h2 className="font-semibold">Pending invitations</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden sm:table-cell">Expires</TableHead>
                  <TableHead className="sr-only">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invites.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="font-medium">{i.email}</TableCell>
                    <TableCell>{isRole(i.role) ? ROLE_LABELS[i.role] : i.role}</TableCell>
                    <TableCell className="hidden sm:table-cell">{formatDateTime(i.expires_at, timezone)}</TableCell>
                    <TableCell className="text-right">
                      <RevokeInvitationButton id={i.id} email={i.email} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}

        <section className="grid gap-3">
          <h2 className="font-semibold">Members</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="sr-only">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {((members ?? []) as Member[]).map((m) => (
                <TableRow key={m.membership_id}>
                  <TableCell>
                    <div className="font-medium">{m.full_name || m.email}</div>
                    <div className="text-xs text-muted-foreground">{m.email}</div>
                  </TableCell>
                  <TableCell>{isRole(m.role) ? ROLE_LABELS[m.role] : m.role}</TableCell>
                  <TableCell>
                    <StatusBadge value={m.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    {m.user_id === session.userId ? (
                      <span className="text-xs text-muted-foreground">You</span>
                    ) : (
                      <MemberActions membershipId={m.membership_id} name={m.full_name || m.email} role={m.role} status={m.status} />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
    </>
  );
}
