"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const sectionSchema = z.object({
  id: z.uuid(),
  label: z.string().trim().min(2, "Enter a label").max(80),
  guidance: z.string().trim().max(500).transform((v) => v || null),
  active: z.boolean(),
  required: z.boolean(),
  required_support_type_ids: z.array(z.uuid()).max(50),
});

export async function saveNoteSection(input: z.input<typeof sectionSchema>): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const parsed = sectionSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the section." };
  const { id, ...values } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("progress_note_sections").update(values).eq("id", id).eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't save the section.") };
  revalidatePath("/settings/notes");
  return { ok: true, message: "Section saved." };
}

export async function saveNoteSettings(input: { requireApproval: boolean; aiAssistant: boolean }): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_note_settings", {
    p_org: session.active.organisationId,
    p_require_approval: Boolean(input.requireApproval),
    p_ai_assistant: Boolean(input.aiAssistant),
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the settings.") };
  revalidatePath("/settings/notes");
  return { ok: true, message: "Settings saved." };
}
