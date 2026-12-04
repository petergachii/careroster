/** House teams and staffing (1.1.7): shared types and pure helpers. */

export type AssignmentType = "permanent" | "regular" | "relief" | "temporary";
export type TeamRole = "member" | "team_leader" | "house_manager";

export const ASSIGNMENT_TYPES: { value: AssignmentType; label: string }[] = [
  { value: "permanent", label: "Permanent" },
  { value: "regular", label: "Regular" },
  { value: "relief", label: "Relief" },
  { value: "temporary", label: "Temporary" },
];
export const TEAM_ROLES: { value: TeamRole; label: string }[] = [
  { value: "member", label: "Team member" },
  { value: "team_leader", label: "Team leader" },
  { value: "house_manager", label: "House manager" },
];
export const typeLabel = (t: string) => ASSIGNMENT_TYPES.find((x) => x.value === t)?.label ?? t;
export const roleLabel = (r: string) => TEAM_ROLES.find((x) => x.value === r)?.label ?? r;

export type HouseAssignment = {
  id: string;
  location_id: string;
  employee_id: string;
  assignment_type: AssignmentType;
  team_role: TeamRole;
  starts_on: string;
  ends_on: string | null;
  notes: string | null;
  end_reason: string | null;
};

/** Current, upcoming and past assignments for a given day (YYYY-MM-DD). */
export function groupAssignments<T extends Pick<HouseAssignment, "starts_on" | "ends_on" | "team_role" | "assignment_type">>(rows: T[], today: string) {
  const current = rows.filter((a) => a.starts_on <= today && (!a.ends_on || a.ends_on >= today));
  const upcoming = rows.filter((a) => a.starts_on > today);
  const past = rows.filter((a) => a.ends_on !== null && a.ends_on < today);
  const roleOrder: Record<string, number> = { house_manager: 0, team_leader: 1, member: 2 };
  const typeOrder: Record<string, number> = { permanent: 0, regular: 1, temporary: 2, relief: 3 };
  current.sort((a, b) => roleOrder[a.team_role] - roleOrder[b.team_role] || typeOrder[a.assignment_type] - typeOrder[b.assignment_type]);
  upcoming.sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  past.sort((a, b) => (b.ends_on ?? "").localeCompare(a.ends_on ?? ""));
  return { current, upcoming, past };
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Days as text: "Every day", "Mon–Fri", "Sat, Sun", "Mon, Wed, Fri". */
export function daysLabel(days: number[]) {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 7) return "Every day";
  const weekdays = [1, 2, 3, 4, 5];
  if (set.length === 5 && weekdays.every((d) => set.includes(d))) return "Mon–Fri";
  if (set.length === 2 && set[0] === 0 && set[1] === 6) return "Sat, Sun";
  // Show Monday first.
  return [...set.filter((d) => d !== 0), ...set.filter((d) => d === 0)].map((d) => DAY[d]).join(", ");
}
export const DAY_OPTIONS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: d, label: DAY[d] }));

export type CoverageSlot = {
  slot_date: string;
  requirement_id: string;
  label: string;
  starts_at: string;
  ends_at: string;
  required: number;
  confirmed: number;
  offered: number;
  relief: number;
  open_shifts: number;
};

/** Windows short of staff, and how many workers are missing in total. */
export function coverageGaps(slots: CoverageSlot[]) {
  const gaps = slots.filter((s) => s.confirmed < s.required);
  return { gaps, short: gaps.reduce((n, s) => n + (s.required - s.confirmed), 0), windows: slots.length };
}

/** "06:00" style time from a "HH:MM:SS" column. */
export const shortTime = (t: string) => t.slice(0, 5);
