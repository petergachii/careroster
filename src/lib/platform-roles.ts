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
  platform_support_admin: "Everything read-only admins see, plus the administrators list and time-limited, read-only support sessions into one organisation.",
  platform_superadmin: "Full platform control: suspends and reactivates organisations, grants platform roles, and approves another admin's request to make changes during support.",
};

/** Human wording for platform audit actions. */
export const PLATFORM_ACTION_LABELS: Record<string, string> = {
  organisation_suspended: "Suspended organisation",
  organisation_reactivated: "Reactivated organisation",
  platform_role_granted: "Granted platform role",
  platform_role_revoked: "Removed platform role",
  support_session_started: "Opened read-only support access",
  support_write_requested: "Requested support access to make changes",
  support_write_approved: "Approved support access to make changes",
  support_view: "Support viewed",
  support_role_changed: "Support changed a member's role",
  support_session_ended: "Ended support session",
  support_session_ended_by_organisation: "Organisation ended support session",
  passkey_policy_changed: "Changed platform passkey settings",
  passkey_recovery: "Reset a person's passkey",
};
