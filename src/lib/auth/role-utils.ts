import type { Permission, Role } from "@/lib/auth/permissions";

export type RoleSummary = {
  id: string;
  name: string;
  description: string | null;
  baseRole: Role;
  systemKey: Role | null;
  active: boolean;
  permissions: Permission[];
  memberCount: number;
  updatedAt: string;
};

export type PermissionInfo = {
  key: Permission;
  module: string;
  label: string;
  description: string;
  sensitive: boolean;
  selfService: boolean;
};

/**
 * Mirrors private.can_grant_role so menus only offer roles the database will
 * accept: an Administrator can give any role; anyone else only roles whose
 * permissions they hold themselves (self-service ones excepted).
 */
export function canGrant(
  me: { isAdministrator: boolean; permissions: readonly Permission[] },
  role: RoleSummary,
  catalogue: PermissionInfo[],
) {
  if (!role.active) return false;
  if (me.isAdministrator) return true;
  if (role.systemKey === "administrator") return false;
  const selfService = new Set(
    catalogue.filter((p) => p.selfService).map((p) => p.key),
  );
  return role.permissions.every(
    (p) => selfService.has(p) || me.permissions.includes(p),
  );
}

/** Group the catalogue by module, keeping catalogue order. */
export function groupByModule(catalogue: PermissionInfo[]) {
  const groups: { module: string; permissions: PermissionInfo[] }[] = [];
  for (const p of catalogue) {
    const g = groups.find((x) => x.module === p.module);
    if (g) g.permissions.push(p);
    else groups.push({ module: p.module, permissions: [p] });
  }
  return groups;
}
