import "server-only";
import { createClient } from "@/lib/supabase/server";
import { toLocalParts } from "@/lib/tz";
import type { AvailabilityData } from "./availability-editor";

/** An employee's weekly availability and upcoming unavailability, with dates in the org's zone. */
export async function loadAvailability(employeeId: string, tz: string): Promise<AvailabilityData> {
  const supabase = await createClient();
  const [{ data: windows }, { data: away }] = await Promise.all([
    supabase.from("employee_availability").select("id, day_of_week, start_time, end_time").eq("employee_id", employeeId).order("day_of_week").order("start_time"),
    supabase
      .from("employee_unavailability")
      .select("id, kind, status, starts_at, ends_at, reason")
      .eq("employee_id", employeeId)
      .gt("ends_at", new Date().toISOString())
      .order("starts_at"),
  ]);
  return {
    windows: (windows ?? []).map((w) => ({
      id: w.id,
      day: w.day_of_week,
      start: w.start_time.slice(0, 5),
      end: w.end_time.slice(0, 5) === "00:00" ? "24:00" : w.end_time.slice(0, 5),
    })),
    away: (away ?? []).map((u) => ({
      id: u.id,
      kind: u.kind,
      status: u.status,
      from: toLocalParts(u.starts_at, tz).date,
      to: toLocalParts(new Date(new Date(u.ends_at).getTime() - 1000), tz).date,
      reason: u.reason,
    })),
  };
}
