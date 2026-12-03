/**
 * Role-based permissions for the UI and server actions.
 *
 * This mirrors — and must never be looser than — the RLS policies in
 * supabase/migrations/*_rls.sql. The database is the real enforcement
 * point; this map decides what to SHOW and lets server actions fail fast
 * with a clear message instead of a database error.
 *
 * To add a role: add it to the org_role enum (new migration), add it here,
 * and add matching RLS policies.
 */
export const ROLES = ["administrator", "coordinator", "support_worker"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  administrator: "Administrator",
  coordinator: "Rostering coordinator",
  support_worker: "Support worker",
};

export const PERMISSIONS = [
  "organisation.update",
  "users.manage",
  "participants.view",
  "participants.manage",
  "participants.view_sensitive",
  "employees.view",
  "employees.manage",
  "shifts.view_all",
  "shifts.manage",
  "shifts.allocate",
  "shifts.override_conflicts",
  "shifts.respond",
  "availability.view_all",
  "availability.manage_own",
  "leave.approve",
  "reports.view",
  "audit.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MANAGER_COMMON: Permission[] = [
  "participants.view",
  "participants.manage",
  "participants.view_sensitive",
  "employees.view",
  "shifts.view_all",
  "shifts.manage",
  "shifts.allocate",
  "availability.view_all",
  "leave.approve",
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  administrator: new Set<Permission>([
    ...MANAGER_COMMON,
    "organisation.update",
    "users.manage",
    "employees.manage",
    "shifts.override_conflicts",
    "reports.view",
    "audit.view",
    "availability.manage_own",
  ]),
  coordinator: new Set<Permission>([...MANAGER_COMMON]),
  support_worker: new Set<Permission>(["shifts.respond", "availability.manage_own"]),
};

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return role ? ROLE_PERMISSIONS[role].has(permission) : false;
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
