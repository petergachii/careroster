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

export const SHIFT_CATEGORIES = [
  "community_access",
  "personal_care",
  "domestic_assistance",
  "daily_living_support",
  "transport",
  "group_activities",
  "overnight_support",
  "sleepover",
  "active_overnight",
  "other",
] as const;
export type ShiftCategory = (typeof SHIFT_CATEGORIES)[number];

export const SHIFT_STATUSES = ["draft", "open", "offered", "assigned", "accepted", "declined", "in_progress", "completed", "cancelled"] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const LOCATION_KINDS = ["head_office", "branch", "sil_home", "community", "program", "other"] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const GOAL_STATUSES = ["active", "achieved", "discontinued"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/** Attendance exceptions a coordinator can record by hand (missed clock-ins/outs are detected automatically). */
export const MANAGER_EXCEPTION_KINDS = [
  "worker_no_show", "late_arrival", "early_departure", "participant_cancellation",
  "worker_cancellation", "interrupted_shift", "emergency_termination",
] as const;

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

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
  // service locations
  head_office: "Head office",
  branch: "Branch",
  sil_home: "SIL home",
  community: "Community location",
  program: "Program",
  // alerts and goals
  info: "Information",
  warning: "Warning",
  critical: "Critical",
  achieved: "Achieved",
  discontinued: "Discontinued",
  // attendance exceptions
  late_arrival: "Late arrival",
  early_departure: "Early departure",
  missed_clock_in: "Missed clock-in",
  missed_clock_out: "Missed clock-out",
  worker_no_show: "Worker no-show",
  participant_cancellation: "Participant cancellation",
  worker_cancellation: "Worker cancellation",
  interrupted_shift: "Interrupted shift",
  emergency_termination: "Emergency termination",
  missing_progress_note: "Clock-out without a progress note",
  resolved: "Resolved",
  worker_app: "Worker app",
  manager_entry: "Entered by coordinator",
  // certifications
  first_aid: "First aid",
  cpr: "CPR",
  manual_handling: "Manual handling",
  medication: "Medication administration",
  training: "Training record",
  // shift categories
  community_access: "Community access",
  personal_care: "Personal care",
  domestic_assistance: "Domestic assistance",
  daily_living_support: "Daily living support",
  transport: "Transport",
  group_activities: "Group activities",
  overnight_support: "Overnight support",
  sleepover: "Sleepover",
  active_overnight: "Active overnight",
  // shift / assignment statuses
  draft: "Draft",
  open: "Unfilled",
  offered: "Offered",
  assigned: "Assigned",
  accepted: "Accepted",
  declined: "Declined",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  withdrawn: "Can't attend",
  // cover needed (vacancies)
  acknowledged: "Being handled",
  closed: "Closed",
  high: "High",
  // leave
  unavailable: "Unavailable",
  leave: "Leave request",
  approved: "Approved",
  rejected: "Rejected",
};

/** Calendar/badge colour per shift status (CSS variables defined in globals.css). */
export const SHIFT_STATUS_COLOR: Record<ShiftStatus, string> = {
  draft: "var(--status-draft)",
  open: "var(--status-open)",
  offered: "var(--status-offered)",
  assigned: "var(--status-assigned)",
  accepted: "var(--status-accepted)",
  declined: "var(--status-declined)",
  in_progress: "var(--status-in-progress)",
  completed: "var(--status-completed)",
  cancelled: "var(--status-cancelled)",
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
  draft: "neutral",
  open: "warning",
  offered: "info",
  assigned: "info",
  accepted: "success",
  declined: "danger",
  in_progress: "info",
  completed: "neutral",
  cancelled: "neutral",
  withdrawn: "danger",
  acknowledged: "info",
  resolved: "success",
  closed: "neutral",
  critical: "danger",
  high: "warning",
  approved: "success",
  rejected: "danger",
};
