"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";
import { fromLocal } from "@/lib/tz";
import { MANAGER_EXCEPTION_KINDS } from "@/lib/domain";

const id = z.uuid();
const wall = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

/** Times arrive as local wall-clock values in the organisation's time zone. */
export async function correctAttendance(input: { assignmentId: string; shiftId: string; clockIn: string; clockOut: string; reason: string }): Promise<ActionResult> {
  const session = await requirePermission("attendance.manage");
  if (!id.safeParse(input.assignmentId).success) return { error: "Allocation not found." };
  if (!wall.safeParse(input.clockIn).success) return { error: "Enter the start date and time.", fieldErrors: { clockIn: ["Enter the start"] } };
  if (input.clockOut && !wall.safeParse(input.clockOut).success) return { error: "Enter a valid finish.", fieldErrors: { clockOut: ["Enter a valid finish"] } };
  if (input.reason.trim().length < 5) return { error: "Give a reason (at least 5 characters).", fieldErrors: { reason: ["Give a reason"] } };
  const tz = session.active.timezone;
  const supabase = await createClient();
  const { error } = await supabase.rpc("correct_attendance", {
    p_assignment: input.assignmentId,
    p_clock_in: fromLocal(input.clockIn, tz).toISOString(),
    p_clock_out: input.clockOut ? fromLocal(input.clockOut, tz).toISOString() : null,
    p_reason: input.reason.trim().slice(0, 1000),
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the correction.") };
  revalidatePath(`/roster/shifts/${input.shiftId}`);
  return { ok: true, message: "Attendance updated. The worker has been notified." };
}

export async function recordException(input: { shiftId: string; assignmentId: string | null; kind: string; reason: string }): Promise<ActionResult> {
  await requirePermission("attendance.manage");
  if (!id.safeParse(input.shiftId).success || (input.assignmentId && !id.safeParse(input.assignmentId).success)) return { error: "Shift not found." };
  if (!(MANAGER_EXCEPTION_KINDS as readonly string[]).includes(input.kind)) return { error: "Choose the kind of exception." };
  if (input.reason.trim().length < 3) return { error: "Describe what happened." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_attendance_exception", {
    p_shift: input.shiftId,
    p_assignment: input.assignmentId || null,
    p_kind: input.kind,
    p_reason: input.reason.trim().slice(0, 1000),
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't record the exception.") };
  revalidatePath(`/roster/shifts/${input.shiftId}`);
  return { ok: true, message: "Exception recorded." };
}

/** Approve a worker clocking out before their progress note is written. */
export async function approveClockOutNoteException(input: { exceptionId: string; shiftId: string; note: string }): Promise<ActionResult> {
  await requirePermission("attendance.manage");
  if (!id.safeParse(input.exceptionId).success) return { error: "Exception not found." };
  if (input.note.trim().length < 3) return { error: "Add a short note about the approval." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_clock_out_note_exception", { p_exception: input.exceptionId, p_note: input.note.trim().slice(0, 900) });
  if (error) return { error: dbErrorMessage(error, "Couldn't approve the request.") };
  revalidatePath(`/roster/shifts/${input.shiftId}`);
  return { ok: true, message: "Approved. The worker can now clock out." };
}

export async function resolveException(input: { exceptionId: string; shiftId: string; resolution: string }): Promise<ActionResult> {
  await requirePermission("attendance.manage");
  if (!id.safeParse(input.exceptionId).success) return { error: "Exception not found." };
  if (input.resolution.trim().length < 3) return { error: "Describe how it was resolved." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_attendance_exception", { p_exception: input.exceptionId, p_resolution: input.resolution.trim().slice(0, 1000) });
  if (error) return { error: dbErrorMessage(error, "Couldn't resolve the exception.") };
  revalidatePath(`/roster/shifts/${input.shiftId}`);
  return { ok: true, message: "Resolved." };
}
