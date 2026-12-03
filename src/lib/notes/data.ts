import "server-only";
import { createClient } from "@/lib/supabase/server";

export type SectionDef = { code: string; label: string; guidance: string | null; required: boolean };
export type NoteRecord = {
  id: string;
  status: "draft" | "submitted" | "returned" | "approved";
  content: Record<string, string>;
  version: number;
  review_comment: string | null;
  submitted_at: string | null;
  updated_at: string;
};

/** Active sections in order, with `required` resolved for a support type. */
export async function noteSections(orgId: string, supportTypeId: string | null): Promise<SectionDef[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("progress_note_sections")
    .select("code, label, guidance, required, required_support_type_ids")
    .eq("organisation_id", orgId)
    .eq("active", true)
    .order("position");
  return (data ?? []).map((s: { code: string; label: string; guidance: string | null; required: boolean; required_support_type_ids: string[] }) => ({
    code: s.code,
    label: s.label,
    guidance: s.guidance,
    required: s.required || (supportTypeId !== null && s.required_support_type_ids.includes(supportTypeId)),
  }));
}

export async function noteSettings(orgId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("organisations").select("notes_require_approval, ai_note_assistant_enabled").eq("id", orgId).single();
  return { requireApproval: Boolean(data?.notes_require_approval), aiEnabled: Boolean(data?.ai_note_assistant_enabled) };
}

/**
 * Confirmed allocations in the last `days` days whose shift has started, paired with
 * each participant, where the worker has no submitted/approved note yet.
 */
export async function outstandingNotes(employeeId: string, days = 14) {
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data } = await supabase
    .from("shift_assignments")
    .select("id, shift_id, shifts!inner(title, starts_at, status, shift_participants(participant_id, participants(first_name, last_name, preferred_name)))")
    .eq("employee_id", employeeId)
    .in("status", ["assigned", "accepted"])
    .gte("shifts.starts_at", since)
    .lte("shifts.starts_at", new Date().toISOString())
    .not("shifts.status", "in", "(cancelled,draft)");
  const { data: notes } = await supabase.from("progress_notes").select("assignment_id, participant_id, status").eq("employee_id", employeeId);
  const done = new Set((notes ?? []).filter((n) => n.status === "submitted" || n.status === "approved").map((n) => `${n.assignment_id}:${n.participant_id}`));
  const status = new Map((notes ?? []).map((n) => [`${n.assignment_id}:${n.participant_id}`, n.status as string]));
  type P = { first_name: string; last_name: string; preferred_name: string | null };
  type Row = { id: string; shift_id: string; shifts: { title: string; starts_at: string; shift_participants: { participant_id: string; participants: P | null }[] } };
  return ((data ?? []) as unknown as Row[]).flatMap((a) =>
    a.shifts.shift_participants
      .filter((sp) => !done.has(`${a.id}:${sp.participant_id}`))
      .map((sp) => ({
        shiftId: a.shift_id,
        title: a.shifts.title,
        startsAt: a.shifts.starts_at,
        participant: sp.participants ? `${sp.participants.preferred_name || sp.participants.first_name} ${sp.participants.last_name}` : "Participant",
        status: status.get(`${a.id}:${sp.participant_id}`) ?? "not started",
      })),
  );
}
