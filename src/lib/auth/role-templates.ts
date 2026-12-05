import type { Permission } from "./permissions";

/**
 * Starting points for an organisation's own roles (the brief's organisation
 * hierarchy). The organisation superadmin is the built-in Administrator role.
 * A template only fills in permissions when the role is created: it is not a
 * second role system, and the "you can only grant what you hold" rule still
 * applies. A Payroll admin template arrives with the payroll permissions.
 */
export type RoleTemplate = {
  key: string;
  name: string;
  description: string;
  base: "coordinator" | "support_worker";
  permissions: Permission[];
};

const OPERATIONS: Permission[] = [
  "shifts.view_all",
  "shifts.manage",
  "shifts.allocate",
  "attendance.view_all",
  "attendance.manage",
  "leave.approve",
  "availability.view_all",
  "employees.view",
  "participants.view",
  "participants.view_sensitive",
  "notes.view_all",
  "notes.review",
  "checklists.view_results",
  "houses.manage",
  "documents.view",
];

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: "organisation_admin",
    name: "Organisation admin",
    description: "Runs the organisation day to day: people, participants, rosters, documents and settings. Can't change roles or their permissions.",
    base: "coordinator",
    permissions: [
      ...OPERATIONS,
      "shifts.override_conflicts",
      "checklists.manage",
      "documents.review",
      "documents.upload",
      "documents.configure",
      "documents.view_restricted",
      "employees.manage",
      "participants.manage",
      "users.manage",
      "audit.view",
      "settings.manage",
      "organisation.update",
      "data.import",
    ],
  },
  {
    key: "operations_manager",
    name: "Operations manager",
    description: "Rosters, allocation, attendance, leave, houses, progress notes and document review across the organisation.",
    base: "coordinator",
    permissions: [...OPERATIONS, "shifts.override_conflicts", "checklists.manage", "documents.review"],
  },
  {
    key: "house_manager",
    name: "House manager",
    description: "Runs their own houses. After adding someone with this role, limit their access to those houses in Users.",
    base: "coordinator",
    permissions: [...OPERATIONS],
  },
];

export function templateByKey(key: string) {
  return ROLE_TEMPLATES.find((t) => t.key === key) ?? null;
}
