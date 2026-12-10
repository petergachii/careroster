/**
 * Permissions for the UI and server actions.
 *
 * The database is the real enforcement point: every access rule and RPC
 * checks a permission through private.has_permission (see migration
 * 20261203000019_roles_permissions.sql). The app reads the signed-in
 * user's permissions from public.my_access() and uses them to decide what to
 * SHOW and to fail fast with a clear message in server actions.
 *
 * PERMISSIONS must match the keys in the public.permissions table
 * (tests/db/roles.test.ts checks this).
 */

/** The legacy role enum. It now only decides which experience someone gets:
 * the manager workspace (administrator, coordinator) or the worker app. */
export const ROLES = [
  "administrator",
  "coordinator",
  "support_worker",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  administrator: "Administrator",
  coordinator: "Rostering coordinator",
  support_worker: "Support worker",
};

/** What a custom role's "base" means to the person using it. */
export const BASE_ROLE_LABELS: Record<
  Exclude<Role, "administrator">,
  string
> = {
  coordinator: "Manager workspace",
  support_worker: "Worker app",
};

export const PERMISSIONS = [
  "shifts.view_all",
  "shifts.manage",
  "shifts.allocate",
  "shifts.override_conflicts",
  "shifts.respond",
  "houses.manage",
  "participants.view",
  "participants.manage",
  "participants.view_sensitive",
  "employees.view",
  "employees.manage",
  "availability.view_all",
  "availability.manage_own",
  "leave.approve",
  "documents.view",
  "documents.view_restricted",
  "documents.upload",
  "documents.review",
  "documents.configure",
  "attendance.view_all",
  "attendance.manage",
  "checklists.view_results",
  "checklists.manage",
  "notes.view_all",
  "notes.review",
  "organisation.update",
  "settings.manage",
  "users.manage",
  "roles.manage",
  "audit.view",
  "data.import",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Anything that carries a permission list — normally the active membership. */
export type PermissionHolder =
  { permissions: readonly Permission[] } | null | undefined;

export function can(holder: PermissionHolder, permission: Permission): boolean {
  return holder ? holder.permissions.includes(permission) : false;
}

export function canAny(
  holder: PermissionHolder,
  permissions: readonly Permission[],
): boolean {
  return permissions.some((p) => can(holder, p));
}

export function isRole(value: unknown): value is Role {
  return (
    typeof value === "string" && (ROLES as readonly string[]).includes(value)
  );
}

export function isPermission(value: unknown): value is Permission {
  return (
    typeof value === "string" &&
    (PERMISSIONS as readonly string[]).includes(value)
  );
}

/** Keep only known permission keys (ignores keys a newer database may add). */
export function toPermissions(
  values: readonly unknown[] | null | undefined,
): Permission[] {
  return (values ?? []).filter(isPermission);
}

/**
 * High-impact permissions (mirrors private.is_privileged_permission). Holders
 * need a passkey sooner and confirm again for sensitive changes. The database
 * enforces this; the app only uses it to show the right prompt.
 */
export const PRIVILEGED_PERMISSIONS = [
  "users.manage",
  "roles.manage",
  "organisation.update",
  "settings.manage",
  "data.import",
  "audit.view",
  "documents.review",
  "documents.configure",
] as const satisfies readonly Permission[];

export function hasPrivilegedPermission(permissions: readonly string[]) {
  return PRIVILEGED_PERMISSIONS.some((p) => permissions.includes(p));
}
