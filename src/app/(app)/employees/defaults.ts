import type { EmployeeInput } from "@/lib/validation/people";

type EmployeeRow = Record<string, unknown> & {
  skills?: string[] | null;
  preferred_locations?: string[] | null;
  preferred_weekly_hours?: number | null;
};

/** Form values for a new employee, or from an existing row. */
export function employeeDefaults(row?: EmployeeRow): EmployeeInput {
  const s = (k: string) => (row?.[k] as string | null | undefined) ?? "";
  return {
    first_name: s("first_name"),
    last_name: s("last_name"),
    email: s("email"),
    phone: s("phone"),
    address_line1: s("address_line1"),
    address_line2: s("address_line2"),
    suburb: s("suburb"),
    state: s("state"),
    postcode: s("postcode"),
    employment_type: (s("employment_type") || "casual") as EmployeeInput["employment_type"],
    position: s("position"),
    commencement_date: s("commencement_date"),
    ndis_screening_status: (s("ndis_screening_status") || "not_started") as EmployeeInput["ndis_screening_status"],
    ndis_screening_number: s("ndis_screening_number"),
    ndis_screening_expiry: s("ndis_screening_expiry"),
    wwcc_status: (s("wwcc_status") || "not_applicable") as EmployeeInput["wwcc_status"],
    wwcc_number: s("wwcc_number"),
    wwcc_expiry: s("wwcc_expiry"),
    skills: (row?.skills ?? []).join(", "),
    experience_summary: s("experience_summary"),
    preferred_locations: (row?.preferred_locations ?? []).join(", "),
    preferred_weekly_hours: row?.preferred_weekly_hours != null ? String(row.preferred_weekly_hours) : "",
    status: (s("status") || "active") as EmployeeInput["status"],
  };
}
