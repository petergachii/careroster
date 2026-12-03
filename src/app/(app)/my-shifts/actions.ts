"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

/** Accept or decline an offered/assigned shift. The database checks it's the caller's own. */
export async function respondToShift(assignmentId: string, accept: boolean, reason?: string): Promise<ActionResult> {
  await requirePermission("shifts.respond");
  if (!z.uuid().safeParse(assignmentId).success) return { error: "Shift not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_to_shift_offer", {
    p_assignment: assignmentId,
    p_accept: accept,
    p_reason: accept ? undefined : reason?.trim().slice(0, 500) || undefined,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save your response. Please try again.") };
  revalidatePath("/my-shifts", "layout");
  revalidatePath("/dashboard");
  return { ok: true };
}
