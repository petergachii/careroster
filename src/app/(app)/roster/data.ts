import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { toLocalParts } from "@/lib/tz";
import type { ShiftInput } from "@/lib/validation/shift";
import type { ParticipantOption, ShiftFormOptions } from "./shift-form";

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

/** Support types, service locations and possible contact people for the shift form. */
export async function shiftFormOptions(orgId: string, limitToLocations: string[] | null = null): Promise<ShiftFormOptions> {
  const supabase = await createClient();
  const [{ data: types }, { data: locations }, { data: members }] = await Promise.all([
    supabase.from("support_types").select("id, name, active, default_required_workers").eq("organisation_id", orgId).order("sort_order").order("name"),
    supabase.from("service_locations").select("id, name, active, address_line1, suburb, state, postcode").eq("organisation_id", orgId).order("name"),
    supabase.rpc("list_members", { p_org: orgId }),
  ]);
  type Member = { user_id: string; full_name: string | null; email: string; role: string; status: string };
  return {
    supportTypes: (types ?? []).map((t) => ({ id: t.id, name: t.name, active: t.active, defaultWorkers: t.default_required_workers })),
    // Location-limited staff can only roster at their own locations (the database enforces this too).
    locations: (locations ?? []).filter((l) => !limitToLocations || limitToLocations.includes(l.id)).map((l) => ({ ...l })),
    locationRequired: Boolean(limitToLocations),
    contacts: ((members ?? []) as Member[])
      .filter((m) => m.status === "active" && (m.role === "administrator" || m.role === "coordinator"))
      .map((m) => ({ id: m.user_id, name: m.full_name || m.email })),
  };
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
    support_type_id: s.support_type_id ?? "",
    service_location_id: s.service_location_id ?? "",
    contact_user_id: s.contact_user_id ?? "",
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
