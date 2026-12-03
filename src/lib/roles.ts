import "server-only";
import { createClient } from "@/lib/supabase/server";
import { toPermissions, type Role } from "@/lib/auth/permissions";
import type { PermissionInfo, RoleSummary } from "@/lib/auth/role-utils";

/** Every role in the organisation with its permissions and active-member count. */
export async function loadRoles(orgId: string): Promise<RoleSummary[]> {
  const supabase = await createClient();
  const [{ data: roles }, { data: grants }, { data: members }] =
    await Promise.all([
      supabase
        .from("roles")
        .select(
          "id, name, description, base_role, system_key, active, updated_at",
        )
        .eq("organisation_id", orgId)
        .order("system_key", { ascending: true, nullsFirst: false })
        .order("name"),
      supabase
        .from("role_permissions")
        .select("role_id, permission_key")
        .eq("organisation_id", orgId),
      supabase
        .from("organisation_memberships")
        .select("role_id")
        .eq("organisation_id", orgId)
        .eq("status", "active"),
    ]);
  const byRole = new Map<string, string[]>();
  for (const g of grants ?? [])
    byRole.set(g.role_id, [...(byRole.get(g.role_id) ?? []), g.permission_key]);
  const counts = new Map<string, number>();
  for (const m of members ?? [])
    counts.set(m.role_id, (counts.get(m.role_id) ?? 0) + 1);

  const order: Record<string, number> = {
    administrator: 0,
    coordinator: 1,
    support_worker: 2,
  };
  return (roles ?? [])
    .map((r) => ({
      id: r.id as string,
      name: r.name as string,
      description: (r.description as string | null) ?? null,
      baseRole: r.base_role as Role,
      systemKey: (r.system_key as Role | null) ?? null,
      active: r.active as boolean,
      permissions: toPermissions(byRole.get(r.id) ?? []),
      memberCount: counts.get(r.id) ?? 0,
      updatedAt: r.updated_at as string,
    }))
    .sort(
      (a, b) =>
        (order[a.systemKey ?? ""] ?? 9) - (order[b.systemKey ?? ""] ?? 9) ||
        a.name.localeCompare(b.name),
    );
}

/** The permission catalogue in display order. */
export async function loadPermissionCatalogue(): Promise<PermissionInfo[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("permissions")
    .select("key, module, label, description, sensitive, self_service")
    .order("sort");
  return (data ?? []).flatMap((p) => {
    const [key] = toPermissions([p.key]);
    return key
      ? [
          {
            key,
            module: p.module,
            label: p.label,
            description: p.description,
            sensitive: p.sensitive,
            selfService: p.self_service,
          },
        ]
      : [];
  });
}
