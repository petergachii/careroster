"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrgSession } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const id = z.uuid();
const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy_m: z.number().min(0).max(100000).optional() }).nullable();
const WORKER_KINDS = ["participant_cancellation", "interrupted_shift", "emergency_termination", "worker_cancellation"] as const;

function refresh(shiftId?: string) {
  if (shiftId) revalidatePath(`/my-shifts/${shiftId}`);
  revalidatePath("/my-shifts");
  revalidatePath("/dashboard");
}

/**
 * Clock in. `requestId` is generated once per attempt on the device, so a retry
 * after a dropped connection returns the original record instead of failing.
 */
export async function clockInAction(input: { assignmentId: string; shiftId: string; requestId: string; location: unknown; lateReason?: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.assignmentId).success || !id.safeParse(input.requestId).success) return { error: "Shift not found." };
  const loc = location.safeParse(input.location ?? null);
  const supabase = await createClient();
  const { error } = await supabase.rpc("clock_in", {
    p_assignment: input.assignmentId,
    p_request_id: input.requestId,
    p_location: loc.success ? loc.data : null,
    p_late_reason: input.lateReason?.trim().slice(0, 500) || null,
  });
  if (error?.message === "LATE_REASON_REQUIRED") {
    return { error: `You're ${error.details} minutes late. Add a short reason to clock in.`, data: { need: "late_reason" } };
  }
  if (error) return { error: dbErrorMessage(error, "Couldn't clock in. Check your connection and try again.") };
  refresh(input.shiftId);
  return { ok: true, message: "Clocked in." };
}

export async function clockOutAction(input: {
  assignmentId: string;
  shiftId: string;
  requestId: string;
  completed: boolean | null;
  incompleteTasks?: string;
  earlyReason?: string;
  location: unknown;
}): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.assignmentId).success || !id.safeParse(input.requestId).success) return { error: "Shift not found." };
  if (input.completed === null) return { error: "Say whether you completed the shift.", fieldErrors: { completed: ["Choose one"] } };
  const loc = location.safeParse(input.location ?? null);
  const supabase = await createClient();
  const { error } = await supabase.rpc("clock_out", {
    p_assignment: input.assignmentId,
    p_request_id: input.requestId,
    p_completed: input.completed,
    p_incomplete_tasks: input.incompleteTasks?.trim().slice(0, 2000) || null,
    p_early_reason: input.earlyReason?.trim().slice(0, 500) || null,
    p_location: loc.success ? loc.data : null,
  });
  if (error?.message === "NOTE_REQUIRED") {
    const missing = String(error.details ?? "");
    return {
      error: "Submit your progress note before clocking out. If you can't write it now, ask your coordinator to approve clocking out without it.",
      data: { need: "progress_note", missing },
    };
  }
  if (error?.message === "EARLY_REASON_REQUIRED") {
    return { error: `You're finishing ${error.details} minutes early. Add a short reason.`, data: { need: "early_reason" } };
  }
  if (error) return { error: dbErrorMessage(error, "Couldn't clock out. Check your connection and try again.") };
  refresh(input.shiftId);
  return { ok: true, message: "Clocked out." };
}

/** Ask a coordinator to approve clocking out before the progress note is written. */
export async function requestClockOutNoteException(input: { assignmentId: string; shiftId: string; reason: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.assignmentId).success) return { error: "Shift not found." };
  if (input.reason.trim().length < 3) return { error: "Say why the note can't be written now." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_clock_out_note_exception", { p_assignment: input.assignmentId, p_reason: input.reason.trim().slice(0, 1000) });
  if (error) return { error: dbErrorMessage(error, "Couldn't send the request. Please call your coordinator.") };
  refresh(input.shiftId);
  return { ok: true, message: "Sent to your coordinator. You can clock out once they approve it." };
}

export async function reportShiftProblem(input: { shiftId: string; assignmentId: string; kind: string; reason: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.shiftId).success || !id.safeParse(input.assignmentId).success) return { error: "Shift not found." };
  if (!(WORKER_KINDS as readonly string[]).includes(input.kind)) return { error: "Choose what happened." };
  if (input.reason.trim().length < 3) return { error: "Describe what happened.", fieldErrors: { reason: ["Describe what happened"] } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_attendance_exception", {
    p_shift: input.shiftId,
    p_assignment: input.assignmentId,
    p_kind: input.kind,
    p_reason: input.reason.trim().slice(0, 1000),
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't send the report. Please call your coordinator.") };
  refresh(input.shiftId);
  return { ok: true, message: "Reported to your coordinator." };
}
