import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { toLocalParts } from "@/lib/tz";
import type { ShiftInput } from "@/lib/validation/shift";
import type { ParticipantOption } from "./shift-form";

export async function participantOptions(orgId: string): Promise<ParticipantOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("participants")
    .select("id, first_name, last_name, preferred_name, address_line1, suburb, state, postcode")
    .eq("organisation_id", orgId)
    .is("archived_at", null)
    .eq("status", "active")
    .order("last_name");
  return (data ?? []).map((p) => ({
    id: p.id,
    name: fullName(p),
    address_line1: p.address_line1,
    suburb: p.suburb,
    state: p.state,
    postcode: p.postcode,
  }));
}

export async function employeeNames(orgId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("employees").select("id, first_name, last_name").eq("organisation_id", orgId);
  return Object.fromEntries((data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`]));
}

/** Load a shift as form values (local times in the org's zone). */
export async function shiftFormValues(shiftId: string, orgId: string, tz: string) {
  const supabase = await createClient();
  const [{ data: s }, { data: sp }, { data: notes }] = await Promise.all([
    supabase.from("shifts").select("*").eq("id", shiftId).eq("organisation_id", orgId).maybeSingle(),
    supabase.from("shift_participants").select("participant_id").eq("shift_id", shiftId),
    supabase.from("shift_internal_notes").select("notes").eq("shift_id", shiftId).maybeSingle(),
  ]);
  if (!s) return null;
  const start = toLocalParts(s.starts_at, tz);
  const end = toLocalParts(s.ends_at, tz);
  const values: ShiftInput = {
    title: s.title,
    category: s.category,
    status: s.status === "draft" ? "draft" : "open",
    date: start.date,
    start_time: start.time,
    end_time: end.time,
    participant_ids: (sp ?? []).map((r: { participant_id: string }) => r.participant_id),
    required_workers: s.required_workers,
    location_name: s.location_name ?? "",
    address_line1: s.address_line1 ?? "",
    suburb: s.suburb ?? "",
    state: s.state ?? "",
    postcode: s.postcode ?? "",
    description: s.description ?? "",
    internal_notes: notes?.notes ?? "",
    repeat: "none",
    by_weekday: [],
    repeat_end: "until",
    until: "",
    count: "",
    override_reason: "",
    duplicated_from: "",
  };
  return { shift: s, values };
}
