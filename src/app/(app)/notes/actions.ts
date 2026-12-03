"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession, requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const id = z.uuid();
const content = z.record(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), z.string().max(4000));

function refresh(path?: string) {
  if (path) revalidatePath(path);
  revalidatePath("/notes", "layout");
  revalidatePath("/dashboard");
}

export async function saveNoteDraft(input: { assignmentId: string; participantId: string; content: Record<string, string>; path: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.assignmentId).success || !id.safeParse(input.participantId).success) return { error: "Shift not found." };
  const c = content.safeParse(input.content);
  if (!c.success) return { error: "A section is too long (4,000 characters maximum)." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_progress_note", { p_assignment: input.assignmentId, p_participant: input.participantId, p_content: c.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the draft. Check your connection and try again.") };
  refresh(input.path);
  return { ok: true, message: "Draft saved.", data: { id: data as string } };
}

export async function submitNote(input: { assignmentId: string; participantId: string; content: Record<string, string>; path: string }): Promise<ActionResult> {
  const saved = await saveNoteDraft(input);
  if (saved.error) return saved;
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_progress_note", { p_note: saved.data!.id });
  if (error) return { error: dbErrorMessage(error, "Couldn't submit the note.") };
  refresh(input.path);
  return { ok: true, message: "Note submitted." };
}

export async function amendNote(input: { noteId: string; content: Record<string, string>; reason: string; path: string }): Promise<ActionResult> {
  await requireOrgSession();
  if (!id.safeParse(input.noteId).success) return { error: "Note not found." };
  const c = content.safeParse(input.content);
  if (!c.success) return { error: "A section is too long (4,000 characters maximum)." };
  if (input.reason.trim().length < 5) return { error: "Give a reason for the amendment (at least 5 characters)." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("amend_progress_note", { p_note: input.noteId, p_content: c.data, p_reason: input.reason.trim().slice(0, 1000) });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the amendment.") };
  refresh(input.path);
  revalidatePath(`/notes/${input.noteId}`);
  return { ok: true, message: "Amendment saved. The original text is kept." };
}

export async function reviewNote(input: { noteId: string; decision: "approve" | "return"; comment: string }): Promise<ActionResult> {
  await requirePermission("shifts.allocate");
  if (!id.safeParse(input.noteId).success) return { error: "Note not found." };
  const supabase = await createClient();
  const { error } =
    input.decision === "approve"
      ? await supabase.rpc("approve_progress_note", { p_note: input.noteId, p_comment: input.comment.trim().slice(0, 2000) || null })
      : await supabase.rpc("return_progress_note", { p_note: input.noteId, p_comment: input.comment.trim().slice(0, 2000) });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the review.") };
  refresh(`/notes/${input.noteId}`);
  return { ok: true, message: input.decision === "approve" ? "Note approved." : "Returned to the worker for clarification." };
}
