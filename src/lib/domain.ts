/** Enum values and human labels shared by forms, tables and validation. Mirrors the Postgres enums. */

export const PARTICIPANT_STATUSES = ["active", "inactive", "discharged"] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

export const COMMUNICATION_METHODS = ["phone", "sms", "email", "in_person", "via_nominee", "other"] as const;
export type CommunicationMethod = (typeof COMMUNICATION_METHODS)[number];

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "casual", "contractor"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYEE_STATUSES = ["active", "on_leave", "inactive"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const CHECK_STATUSES = ["not_started", "pending", "cleared", "expired", "barred", "not_applicable"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export const CERTIFICATION_KINDS = ["first_aid", "cpr", "manual_handling", "medication", "training", "other"] as const;
export type CertificationKind = (typeof CERTIFICATION_KINDS)[number];

export const MEMBERSHIP_STATUSES = ["active", "invited", "suspended"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const LABELS: Record<string, string> = {
  // participant / employee / membership status
  active: "Active",
  inactive: "Inactive",
  discharged: "Discharged",
  on_leave: "On leave",
  invited: "Invited",
  suspended: "Suspended",
  // communication
  phone: "Phone call",
  sms: "Text message",
  email: "Email",
  in_person: "In person",
  via_nominee: "Via nominee",
  other: "Other",
  // employment
  full_time: "Full-time",
  part_time: "Part-time",
  casual: "Casual",
  contractor: "Contractor",
  // checks
  not_started: "Not started",
  pending: "Pending",
  cleared: "Cleared",
  expired: "Expired",
  barred: "Barred",
  not_applicable: "Not applicable",
  // certifications
  first_aid: "First aid",
  cpr: "CPR",
  manual_handling: "Manual handling",
  medication: "Medication administration",
  training: "Training record",
};

export const label = (value: string | null | undefined) => (value ? (LABELS[value] ?? value) : "—");

export type Tone = "neutral" | "success" | "warning" | "danger" | "info";

export const STATUS_TONE: Record<string, Tone> = {
  active: "success",
  cleared: "success",
  inactive: "neutral",
  not_applicable: "neutral",
  discharged: "neutral",
  on_leave: "info",
  invited: "info",
  pending: "warning",
  not_started: "warning",
  suspended: "danger",
  expired: "danger",
  barred: "danger",
};
