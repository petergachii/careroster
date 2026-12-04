import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { canGrant } from "@/lib/auth/role-utils";
import { loadPermissionCatalogue, loadRoles } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InviteForm } from "./invite-form";
import Link from "next/link";
import { AddToEmployeesButton, MemberActions, RevokeInvitationButton, type RoleOption } from "./member-actions";
import { UsersTabs } from "./tabs";
import { LocationAccessButton } from "./location-access";
import { coversScope, grantableLocations, scopeLabel, type LocationOption } from "@/lib/auth/scope";

export const metadata: Metadata = { title: "Users and invitations" };

type Member = {
  membership_id: string;
  user_id: string;
  full_name: string | null;
  email: string;
  role_id: string;
  role_name: string;
  status: string;
  employee_id: string | null;
  location_ids: string[] | null;
};

export default async function UsersPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "users.manage")) redirect(can(session.active, "roles.manage") ? "/settings/roles" : "/dashboard");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();

  const [{ data: members }, { data: invites }, roles, catalogue, { data: locationRows }] = await Promise.all([
    supabase.rpc("list_members", { p_org: organisationId }),
    supabase
      .from("invitations")
      .select("id, email, role_id, created_at, expires_at")
      .eq("organisation_id", organisationId)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }),
    loadRoles(organisationId),
    loadPermissionCatalogue(),
    supabase.from("service_locations").select("id, name").eq("organisation_id", organisationId).eq("active", true).order("name"),
  ]);
  const allLocations: LocationOption[] = locationRows ?? [];
  // Location-limited managers can only hand out their own locations.
  const myLocations = session.active.locationIds;
  const handOut = grantableLocations(myLocations, allLocations);
  const grantable = (id: string) => {
    const r = roles.find((x) => x.id === id);
    return r ? canGrant(session.active, r, catalogue) : false;
  };
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const canEmployees = can(session.active, "employees.manage");
  const options: RoleOption[] = roles.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, grantable: grantable(r.id) }));

  return (
    <>
      <PageHeader
        title="Users and invitations"
        description="People who can sign in to this organisation, and their roles."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Users and invitations" }]}
      />
      <div className="grid gap-6">
        <UsersTabs current="users" holder={session.active} />
        <Card>
          <CardHeader>
            <CardTitle>Invite someone</CardTitle>
            <CardDescription>
              People who join with a worker-app role (such as Support worker) are added to Employees automatically, so
              they can be rostered. Anyone else can be added to Employees from the list below.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InviteForm
              roles={options}
              defaultRoleId={roles.find((r) => r.systemKey === "coordinator")?.id}
              locations={handOut}
              allowAllLocations={myLocations === null}
            />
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
                    <TableCell>{roleName.get(i.role_id) ?? "—"}</TableCell>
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
                <TableHead className="hidden lg:table-cell">Locations</TableHead>
                <TableHead className="hidden md:table-cell">Employee record</TableHead>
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
                  <TableCell>{m.role_name}</TableCell>
                  <TableCell className="hidden max-w-56 text-sm lg:table-cell">
                    {m.user_id !== session.userId && grantable(m.role_id) && coversScope(myLocations, m.location_ids) && m.status === "active" ? (
                      <LocationAccessButton
                        membershipId={m.membership_id}
                        name={m.full_name || m.email}
                        current={m.location_ids}
                        locations={handOut}
                        allowAll={myLocations === null}
                      />
                    ) : (
                      scopeLabel(m.location_ids, allLocations)
                    )}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {m.employee_id ? (
                      <Link href={`/employees/${m.employee_id}`} className="text-sm text-primary hover:underline">
                        View
                      </Link>
                    ) : canEmployees && m.status === "active" ? (
                      <AddToEmployeesButton membershipId={m.membership_id} name={m.full_name || m.email} />
                    ) : (
                      <span className="text-sm text-muted-foreground">None</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge value={m.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    {m.user_id === session.userId ? (
                      <span className="text-xs text-muted-foreground">You</span>
                    ) : (
                      <MemberActions
                        membershipId={m.membership_id}
                        name={m.full_name || m.email}
                        roleId={m.role_id}
                        status={m.status}
                        roles={options}
                        editable={grantable(m.role_id) && coversScope(myLocations, m.location_ids)}
                      />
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
