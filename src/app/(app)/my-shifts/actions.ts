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

export type CannotAttendResult = { error: string } | { ok: true; phoneNow: boolean; phone: string | null };

/**
 * Tell the rostering team you can't work a shift you're rostered on. The
 * database checks it's yours and hasn't started, keeps the allocation as
 * "can't attend", and alerts the people responsible for finding cover.
 */
export async function reportCannotAttend(assignmentId: string, reason: string): Promise<CannotAttendResult> {
  await requirePermission("shifts.respond");
  if (!z.uuid().safeParse(assignmentId).success) return { error: "Shift not found." };
  const text = reason.trim().slice(0, 500);
  if (text.length < 3) return { error: "Say briefly why you can't attend." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_cannot_attend", { p_assignment: assignmentId, p_reason: text });
  if (error) return { error: dbErrorMessage(error, "Couldn't send that. Please phone your coordinator.") };
  revalidatePath("/my-shifts", "layout");
  revalidatePath("/dashboard");
  const r = (data ?? {}) as { phone_now?: boolean; phone?: string | null };
  return { ok: true, phoneNow: Boolean(r.phone_now), phone: r.phone ?? null };
}
