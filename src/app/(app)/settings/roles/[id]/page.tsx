import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can, type Permission } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadPermissionCatalogue, loadRoles } from "@/lib/roles";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PermissionMatrix, RoleActions, RoleDetailsForm } from "../role-editor";

export const metadata: Metadata = { title: "Role" };

type HistoryRow = {
  id: string;
  action: string;
  added: string[];
  removed: string[];
  details: { from?: string; to?: string; name?: string };
  actor_name: string;
  created_at: string;
};

const ACTION_LABELS: Record<string, string> = {
  created: "Created",
  renamed: "Renamed",
  permissions_changed: "Permissions changed",
  deactivated: "Deactivated",
  reactivated: "Reactivated",
};

export default async function RolePage({
  params,
}: PageProps<"/settings/roles/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "roles.manage")) redirect("/dashboard");
  const supabase = await createClient();
  const [roles, catalogue, { data: members }, { data: history }] =
    await Promise.all([
      loadRoles(session.active.organisationId),
      loadPermissionCatalogue(),
      supabase.rpc("role_members", { p_role: id }),
      supabase.rpc("role_history", { p_role: id }),
    ]);
  const role = roles.find((r) => r.id === id);
  if (!role) notFound();

  const isAdminRole = role.systemKey === "administrator";
  const isOwnRole = role.id === session.active.roleId;
  const lockedReason = isAdminRole
    ? "The Administrator role always has every permission and cannot be changed, so an organisation can never lock itself out."
    : isOwnRole
      ? "This is your own role. Ask another administrator to change its permissions."
      : null;
  const grantable: Permission[] = catalogue
    .filter(
      (p) =>
        session.active.isAdministrator ||
        p.selfService ||
        session.active.permissions.includes(p.key),
    )
    .map((p) => p.key);
  const labelOf = new Map(catalogue.map((p) => [p.key as string, p.label]));
  const names = (keys: string[]) =>
    keys.map((k) => labelOf.get(k) ?? k).join(", ");
  const tz = session.active.timezone;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {role.name}
            {role.systemKey && <Badge variant="secondary">Built-in</Badge>}
            {!role.active && <Badge variant="outline">Inactive</Badge>}
          </span>
        }
        description={role.description ?? undefined}
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Roles and permissions", href: "/settings/roles" },
          { label: role.name },
        ]}
        actions={
          <RoleActions
            roleId={role.id}
            name={role.name}
            active={role.active}
            isSystem={Boolean(role.systemKey)}
            memberCount={role.memberCount}
          />
        }
      />
      <div className="grid gap-6">
        <section className="grid gap-3" aria-labelledby="perm-heading">
          <h2 id="perm-heading" className="font-semibold">
            Permissions
          </h2>
          <PermissionMatrix
            roleId={role.id}
            roleName={role.name}
            baseRole={role.baseRole}
            catalogue={catalogue}
            initial={role.permissions}
            grantable={grantable}
            lockedReason={lockedReason}
          />
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          {!isAdminRole && (
            <Card>
              <CardHeader>
                <CardTitle>Details</CardTitle>
              </CardHeader>
              <CardContent>
                <RoleDetailsForm
                  roleId={role.id}
                  name={role.name}
                  description={role.description}
                  canRename={!role.systemKey}
                />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>
                People with this role ({(members ?? []).length})
              </CardTitle>
              <CardDescription>
                Change someone&apos;s role on the Users page.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(members ?? []).length ? (
                <ul className="grid gap-2 text-sm">
                  {(
                    members as {
                      membership_id: string;
                      full_name: string | null;
                      email: string;
                      status: string;
                    }[]
                  ).map((m) => (
                    <li
                      key={m.membership_id}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        <span className="font-medium">
                          {m.full_name || m.email}
                        </span>{" "}
                        <span className="text-muted-foreground">{m.email}</span>
                      </span>
                      <StatusBadge value={m.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nobody has this role yet.
                </p>
              )}
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Change history</CardTitle>
              <CardDescription>
                Who changed this role, and what changed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(history ?? []).length ? (
                <ol className="grid gap-3 text-sm">
                  {(history as HistoryRow[]).map((h) => (
                    <li key={h.id} className="grid gap-0.5 border-l-2 pl-3">
                      <span className="font-medium">
                        {ACTION_LABELS[h.action] ?? h.action}
                        {h.action === "renamed" &&
                          h.details.from &&
                          ` from “${h.details.from}” to “${h.details.to}”`}
                      </span>
                      {h.added.length > 0 && (
                        <span>Added: {names(h.added)}</span>
                      )}
                      {h.removed.length > 0 && (
                        <span>Removed: {names(h.removed)}</span>
                      )}
                      <span className="text-muted-foreground">
                        {h.actor_name} · {formatDateTime(h.created_at, tz)}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No changes recorded since roles were introduced.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
