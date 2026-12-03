"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, fieldErrors, optionalText, type ActionResult } from "@/lib/actions";
import { CERTIFICATION_KINDS } from "@/lib/domain";

const optionalId = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || z.uuid().safeParse(v).success, "Choose from the list");

const templateSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a name").max(120),
    description: optionalText(1000),
    support_type_id: optionalId,
    participant_id: optionalId,
    active: z.preprocess((v) => v === "on", z.boolean()),
  })
  .refine((t) => t.support_type_id || t.participant_id, { message: "Choose a support type, a participant, or both", path: ["support_type_id"] });

const itemSchema = z.object({
  label: z.string().trim().min(2, "Describe the task").max(200),
  guidance: optionalText(1000),
  requires_explanation: z.preprocess((v) => v === "on", z.boolean()),
  required_credential: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (CERTIFICATION_KINDS as readonly string[]).includes(v), "Choose a credential"),
});

const uuid = z.uuid();

export async function saveChecklistTemplate(_: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const parsed = templateSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const id = fd.get("id");
  const org = session.active.organisationId;
  const supabase = await createClient();
  const { error } = uuid.safeParse(id).success
    ? await supabase.from("checklist_templates").update(parsed.data).eq("id", id as string).eq("organisation_id", org)
    : await supabase.from("checklist_templates").insert({ ...parsed.data, organisation_id: org, created_by: session.userId });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the checklist.") };
  revalidatePath("/settings/checklists");
  return { ok: true, message: uuid.safeParse(id).success ? "Checklist saved." : `${parsed.data.name} created. Add its tasks below.` };
}

export async function addChecklistItem(templateId: string, _: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  if (!uuid.safeParse(templateId).success) return { error: "Checklist not found." };
  const parsed = itemSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data: last } = await supabase.from("checklist_template_items").select("position").eq("template_id", templateId).order("position", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("checklist_template_items").insert({
    ...parsed.data,
    organisation_id: session.active.organisationId,
    template_id: templateId,
    position: (last?.position ?? 0) + 1,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the task.") };
  revalidatePath("/settings/checklists");
  return { ok: true };
}

export async function removeChecklistItem(itemId: string): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  if (!uuid.safeParse(itemId).success) return { error: "Task not found." };
  const supabase = await createClient();
  const { error } = await supabase.from("checklist_template_items").delete().eq("id", itemId).eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't remove the task.") };
  revalidatePath("/settings/checklists");
  return { ok: true };
}
