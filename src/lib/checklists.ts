import "server-only";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import type { Checklist } from "@/components/checklist-panel";

/** A shift's checklists with their answers (RLS limits who can read them). */
export async function loadShiftChecklists(shiftId: string, timezone: string): Promise<Checklist[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("shift_checklists")
    .select(
      "id, name, created_at, shift_checklist_items(id, position, label, guidance, requires_explanation, required_credential, checklist_responses(status, explanation, observation, responded_by, responded_at))",
    )
    .eq("shift_id", shiftId)
    .order("created_at");
  type R = { status: string; explanation: string | null; observation: string | null; responded_by: string | null; responded_at: string };
  type I = { id: string; position: number; label: string; guidance: string | null; requires_explanation: boolean; required_credential: string | null; checklist_responses: R[] | R | null };
  type C = { id: string; name: string; shift_checklist_items: I[] };
  const lists = (data ?? []) as unknown as C[];
  const ids = [...new Set(lists.flatMap((c) => c.shift_checklist_items.flatMap((i) => [i.checklist_responses].flat().filter(Boolean).map((r) => r!.responded_by))).filter(Boolean) as string[])];
  const { data: people } = ids.length ? await supabase.from("user_profiles").select("id, full_name").in("id", ids) : { data: [] as { id: string; full_name: string }[] };
  const name = Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]));
  return lists.map((c) => ({
    id: c.id,
    name: c.name,
    items: [...c.shift_checklist_items]
      .sort((a, b) => a.position - b.position)
      .map((i) => {
        const r = [i.checklist_responses].flat().filter(Boolean)[0] as R | undefined;
        return {
          id: i.id,
          label: i.label,
          guidance: i.guidance,
          requiresExplanation: i.requires_explanation,
          requiredCredential: i.required_credential,
          response: r
            ? { status: r.status, explanation: r.explanation, observation: r.observation, by: (r.responded_by && name[r.responded_by]) || null, at: formatDateTime(r.responded_at, timezone) }
            : null,
        };
      }),
  }));
}
