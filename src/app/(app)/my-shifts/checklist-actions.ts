"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const STATUSES = ["completed", "not_completed", "not_applicable", "participant_declined", "unable_to_complete"] as const;

export async function startChecklists(shiftId: string, path: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(shiftId).success) return { error: "Shift not found." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_shift_checklists", { p_shift: shiftId });
  if (error) return { error: dbErrorMessage(error, "Couldn't start the checklist.") };
  revalidatePath(path);
  return { ok: true, message: data ? "Checklist ready." : "There is no checklist for this shift." };
}

export async function saveChecklistItem(input: { itemId: string; status: string; explanation: string; observation: string; path: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(input.itemId).success) return { error: "Task not found." };
  if (!(STATUSES as readonly string[]).includes(input.status)) return { error: "Choose an answer." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_checklist_response", {
    p_item: input.itemId,
    p_status: input.status,
    p_explanation: input.explanation.trim().slice(0, 1000) || null,
    p_observation: input.observation.trim().slice(0, 2000) || null,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save. Check your connection and try again.") };
  revalidatePath(input.path);
  return { ok: true };
}
