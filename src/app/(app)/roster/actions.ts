"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { conflictsFrom, dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { shiftSchema, toSavePayload, type ShiftInput } from "@/lib/validation/shift";

const uuid = z.uuid();

function conflictResult(error: { code?: string; message?: string; details?: string | null } | null, fallback: string): ActionResult {
  const conflicts = conflictsFrom(error);
  if (conflicts) return { conflicts, error: "This change creates scheduling conflicts." };
  if (error?.message === "OVERRIDE_NOT_PERMITTED") return { error: "Only an administrator can override scheduling conflicts." };
  return { error: dbErrorMessage(error, fallback) };
}

export async function saveShift(shiftId: string | null, input: ShiftInput): Promise<ActionResult> {
  const session = await requirePermission("shifts.manage");
  const parsed = shiftSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  if (shiftId && !uuid.safeParse(shiftId).success) return { error: "Shift not found." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_shift", {
    p_org: session.active.organisationId,
    p: toSavePayload(parsed.data, shiftId),
  });
  if (error) return conflictResult(error, "Couldn't save the shift.");

  const ids = (data as { shift_ids: string[] }).shift_ids;
  revalidatePath("/roster");
  if (ids.length > 1) redirect(`/roster?date=${parsed.data.date}&created=${ids.length}`);
  redirect(`/roster/shifts/${ids[0]}`);
}

export async function rescheduleShift(shiftId: string, localStart: string, localEnd: string, overrideReason?: string): Promise<ActionResult> {
  await requirePermission("shifts.manage");
  const wall = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
  if (!uuid.safeParse(shiftId).success || !wall.test(localStart) || !wall.test(localEnd)) return { error: "Invalid move." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reschedule_shift", {
    p_shift: shiftId,
    p_local_start: localStart,
    p_local_end: localEnd,
    p_override_reason: overrideReason || undefined,
  });
  if (error) return conflictResult(error, "Couldn't move the shift.");
  revalidatePath("/roster");
  revalidatePath(`/roster/shifts/${shiftId}`);
  return { ok: true };
}

export async function cancelShift(shiftId: string, reason: string): Promise<ActionResult> {
  await requirePermission("shifts.manage");
  if (reason.trim().length < 3) return { error: "Enter a reason for the cancellation." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_shift", { p_shift: shiftId, p_reason: reason.trim().slice(0, 500) });
  if (error) return { error: dbErrorMessage(error, "Couldn't cancel the shift.") };
  revalidatePath("/roster");
  revalidatePath(`/roster/shifts/${shiftId}`);
  return { ok: true };
}

export async function deleteDraftShift(shiftId: string): Promise<ActionResult> {
  const session = await requirePermission("shifts.manage");
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("shifts")
    .delete({ count: "exact" })
    .eq("id", shiftId)
    .eq("organisation_id", session.active.organisationId)
    .eq("status", "draft");
  if (error) return { error: dbErrorMessage(error, "Couldn't delete the shift.") };
  if (!count) return { error: "Only draft shifts can be deleted. Cancel published shifts instead." };
  revalidatePath("/roster");
  redirect("/roster");
}

export async function publishShift(shiftId: string): Promise<ActionResult> {
  const session = await requirePermission("shifts.manage");
  const supabase = await createClient();
  const { error } = await supabase
    .from("shifts")
    .update({ status: "open", updated_by: session.userId })
    .eq("id", shiftId)
    .eq("organisation_id", session.active.organisationId)
    .eq("status", "draft");
  if (error) return { error: dbErrorMessage(error, "Couldn't publish the shift.") };
  revalidatePath("/roster");
  revalidatePath(`/roster/shifts/${shiftId}`);
  return { ok: true };
}

export async function allocateWorker(
  shiftId: string,
  employeeId: string,
  mode: "offer" | "assign",
  overrideReason?: string,
): Promise<ActionResult> {
  await requirePermission("shifts.allocate");
  if (!uuid.safeParse(shiftId).success || !uuid.safeParse(employeeId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_worker", {
    p_shift: shiftId,
    p_employee: employeeId,
    p_mode: mode,
    p_override_reason: overrideReason?.trim() || undefined,
  });
  if (error) return conflictResult(error, "Couldn't allocate this worker.");
  revalidatePath(`/roster/shifts/${shiftId}`);
  revalidatePath("/roster");
  return { ok: true };
}

export async function removeAllocation(shiftId: string, assignmentId: string): Promise<ActionResult> {
  await requirePermission("shifts.allocate");
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_assignment", { p_assignment: assignmentId });
  if (error) return { error: dbErrorMessage(error, "Couldn't remove this worker.") };
  revalidatePath(`/roster/shifts/${shiftId}`);
  revalidatePath("/roster");
  return { ok: true };
}
