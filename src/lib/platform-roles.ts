export type PlatformRole = "platform_readonly_admin" | "platform_support_admin" | "platform_superadmin";

export const PLATFORM_RANK: Record<PlatformRole, number> = {
  platform_readonly_admin: 1,
  platform_support_admin: 2,
  platform_superadmin: 3,
};

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  platform_readonly_admin: "Read-only admin",
  platform_support_admin: "Support admin",
  platform_superadmin: "Superadmin",
};

export const PLATFORM_ROLE_HELP: Record<PlatformRole, string> = {
  platform_readonly_admin: "Sees platform statistics, organisations and the platform audit log.",
  platform_support_admin: "Everything read-only admins see, plus the list of platform administrators. Support sessions arrive in the next release.",
  platform_superadmin: "Full platform control: suspends and reactivates organisations and grants platform roles.",
};

/** Human wording for platform audit actions. */
export const PLATFORM_ACTION_LABELS: Record<string, string> = {
  organisation_suspended: "Suspended organisation",
  organisation_reactivated: "Reactivated organisation",
  platform_role_granted: "Granted platform role",
  platform_role_revoked: "Removed platform role",
};
