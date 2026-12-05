/** Shared wording for platform support sessions (platform and organisation views). */
export type SupportStatus = "active" | "pending_approval" | "expired" | "ended";

export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  active: "Active now",
  pending_approval: "Waiting for approval",
  expired: "Expired",
  ended: "Ended",
};

export const SUPPORT_SECTIONS = ["overview", "members", "roles", "locations", "employees", "shifts", "documents", "audit"] as const;
export type SupportSection = (typeof SUPPORT_SECTIONS)[number];

export const SUPPORT_SECTION_LABELS: Record<string, string> = {
  overview: "Overview and settings",
  members: "Users and access",
  roles: "Roles and permissions",
  locations: "Locations",
  employees: "Employees (no contact details)",
  shifts: "Roster, next 14 days (no participant names)",
  documents: "Document records (no files)",
  audit: "Activity log (no changed values)",
};

export const SUPPORT_ACTION_LABELS: Record<string, string> = {
  support_session_started: "Opened read-only access",
  support_write_requested: "Asked for access to make changes",
  support_write_approved: "Access to make changes approved",
  support_view: "Viewed",
  support_role_changed: "Changed a member's role",
  support_session_ended: "Ended the session",
  support_session_ended_by_organisation: "Your organisation ended the session",
};
