import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/** The signed-in user's employee record in the active organisation (null if not linked). */
export const getMyEmployee = cache(
  async (organisationId: string, userId: string) => {
    const supabase = await createClient();
    const { data } = await supabase
      .from("employees")
      .select("id, first_name, last_name, status")
      .eq("organisation_id", organisationId)
      .eq("user_id", userId)
      .maybeSingle();
    return data as {
      id: string;
      first_name: string;
      last_name: string;
      status: string;
    } | null;
  },
);

export type MyShift = {
  assignmentId: string;
  assignmentStatus: string;
  shiftId: string;
  title: string;
  category: string;
  shiftStatus: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  suburb: string | null;
  participants: string[];
};

/** The worker's live allocations whose shifts end after `from` (RLS limits this to their own). */
export async function getMyShifts(
  employeeId: string,
  from: Date,
  to?: Date,
  includeHistory = false,
): Promise<MyShift[]> {
  const supabase = await createClient();
  let q = supabase
    .from("shift_assignments")
    .select(
      "id, status, shifts!inner(id, title, category, status, starts_at, ends_at, location_name, suburb, shift_participants(participants(first_name, last_name, preferred_name)))",
    )
    .eq("employee_id", employeeId)
    .gt("shifts.ends_at", from.toISOString())
    .neq("shifts.status", "draft");
  if (to) q = q.lt("shifts.starts_at", to.toISOString());
  if (!includeHistory) q = q.in("status", ["offered", "assigned", "accepted"]);
  const { data } = await q;

  type P = {
    first_name: string;
    last_name: string;
    preferred_name: string | null;
  };
  type S = {
    id: string;
    title: string;
    category: string;
    status: string;
    starts_at: string;
    ends_at: string;
    location_name: string | null;
    suburb: string | null;
    shift_participants: { participants: P | null }[];
  };
  return (
    (data ?? []) as unknown as { id: string; status: string; shifts: S }[]
  )
    .map((a) => ({
      assignmentId: a.id,
      assignmentStatus: a.status,
      shiftId: a.shifts.id,
      title: a.shifts.title,
      category: a.shifts.category,
      shiftStatus: a.shifts.status,
      startsAt: a.shifts.starts_at,
      endsAt: a.shifts.ends_at,
      location: a.shifts.location_name,
      suburb: a.shifts.suburb,
      participants: a.shifts.shift_participants
        .filter((p) => p.participants)
        .map(
          (p) =>
            `${p.participants!.preferred_name || p.participants!.first_name} ${p.participants!.last_name}`,
        ),
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
