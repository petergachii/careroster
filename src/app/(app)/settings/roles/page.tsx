import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { loadPermissionCatalogue, loadRoles } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UsersTabs } from "../users/tabs";
import { CreateRoleForm } from "./role-editor";

export const metadata: Metadata = { title: "Roles and permissions" };

const USES = {
  administrator: "Full access",
  coordinator: "Manager workspace",
  support_worker: "Worker app",
} as const;

export default async function RolesPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "roles.manage")) redirect("/dashboard");
  const [roles, catalogue] = await Promise.all([
    loadRoles(session.active.organisationId),
    loadPermissionCatalogue(),
  ]);

  return (
    <>
      <PageHeader
        title="Roles and permissions"
        description="A role decides what people can see and change. The database enforces it, not just the menus."
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Roles and permissions" },
        ]}
      />
      <div className="grid gap-6">
        <UsersTabs current="roles" holder={session.active} />
        <section className="grid gap-3" aria-labelledby="roles-heading">
          <h2 id="roles-heading" className="font-semibold">
            Roles ({roles.length})
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead className="hidden sm:table-cell">Uses</TableHead>
                <TableHead>Permissions</TableHead>
                <TableHead>People</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/settings/roles/${r.id}`}
                        className="font-medium hover:underline"
                      >
                        {r.name}
                      </Link>
                      {r.systemKey && (
                        <Badge variant="secondary">Built-in</Badge>
                      )}
                      {r.systemKey === "administrator" && (
                        <Badge variant="outline">Organisation superadmin</Badge>
                      )}
                      {!r.active && <Badge variant="outline">Inactive</Badge>}
                      {r.id === session.active.roleId && (
                        <Badge variant="outline">Your role</Badge>
                      )}
                    </div>
                    {r.description && (
                      <p className="text-xs text-muted-foreground">
                        {r.description}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {USES[r.baseRole]}
                  </TableCell>
                  <TableCell>
                    {r.permissions.length} of {catalogue.length}
                  </TableCell>
                  <TableCell>{r.memberCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
        <Card>
          <CardHeader>
            <CardTitle>Create a role</CardTitle>
            <CardDescription>
              For example an operations manager, house manager, HR officer or
              auditor. Small organisations can keep to the three built-in roles.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateRoleForm
              roles={roles
                .filter((r) => r.active)
                .map((r) => ({ id: r.id, name: r.name }))}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
