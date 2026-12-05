"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";
import { MIGRATION_ENTITIES } from "@/lib/migration/fields";
import { createClient } from "@/lib/supabase/server";

/*
 * Every step runs as the signed-in person through the database functions,
 * which check data.import and the manage permission themselves; nothing here
 * uses elevated credentials. Values are never logged.
 */

const id = z.uuid();
const cell = z.string().max(1000).nullable();

const createSchema = z.object({
  entity: z.enum(MIGRATION_ENTITIES),
  fileName: z.string().trim().min(1).max(255),
  kind: z.enum(["csv", "xlsx"]),
  sheet: z.string().max(100).nullable(),
  header: z.array(z.string().max(200)).min(1).max(200),
});

export async function createBatch(input: z.input<typeof createSchema>): Promise<ActionResult & { id?: string }> {
  const session = await requirePermission("data.import");
  const v = createSchema.safeParse(input);
  if (!v.success) return { error: "The file's headings couldn't be read." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("migration_create_batch", {
    p_org: session.active.organisationId,
    p_entity: v.data.entity,
    p_file_name: v.data.fileName,
    p_kind: v.data.kind,
    p_sheet: v.data.sheet,
    p_header: v.data.header,
  });
  if (error || !data) return { error: dbErrorMessage(error, "Couldn't start the import.") };
  return { ok: true, id: data as string };
}

export async function addRows(batchId: string, firstRow: number, rows: (string | null)[][]): Promise<ActionResult> {
  await requirePermission("data.import");
  const v = z.object({ batchId: id, firstRow: z.number().int().min(1), rows: z.array(z.array(cell).max(200)).min(1).max(1000) }).safeParse({ batchId, firstRow, rows });
  if (!v.success) return { error: "Some rows couldn't be read." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_add_rows", { p_batch: batchId, p_first_row: firstRow, p_rows: rows });
  if (error) return { error: dbErrorMessage(error, "Couldn't upload the rows.") };
  return { ok: true };
}

export async function finishUpload(batchId: string, total: number): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success || !Number.isInteger(total)) return { error: "Import not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_finish_upload", { p_batch: batchId, p_total: total });
  if (error) return { error: dbErrorMessage(error, "Couldn't finish the upload.") };
  revalidatePath("/settings/migration");
  return { ok: true };
}

const mappingSchema = z.record(
  z.string().max(60),
  z.object({
    column: z.number().int().min(0).max(199),
    method: z.enum(["template", "exact", "normalised", "synonym", "similar", "content", "manual"]),
    confidence: z.number().min(0).max(1),
    confirmed: z.boolean(),
  }),
);

export async function saveMapping(
  batchId: string,
  mapping: z.input<typeof mappingSchema>,
  options: { unmapped_acknowledged: boolean; match_names: boolean },
): Promise<ActionResult> {
  await requirePermission("data.import");
  const m = mappingSchema.safeParse(mapping);
  if (!id.safeParse(batchId).success || !m.success) return { error: "The mapping couldn't be saved." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_set_mapping", {
    p_batch: batchId,
    p_mapping: m.data,
    p_options: { unmapped_acknowledged: Boolean(options.unmapped_acknowledged), match_names: Boolean(options.match_names) },
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the mapping.") };
  return { ok: true };
}

export type StepKind = "validate" | "import" | "rollback";
export type StepResult = ActionResult & { done?: boolean; next?: number | null; remaining?: number };

/** One chunk of checking, importing or rolling back. The page calls this until done. */
export async function runStep(batchId: string, kind: StepKind, cursor: number, reason?: string): Promise<StepResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success || !["validate", "import", "rollback"].includes(kind)) return { error: "Import not found." };
  const supabase = await createClient();
  if (kind === "validate") {
    const { data, error } = await supabase.rpc("migration_validate_chunk", { p_batch: batchId, p_from: Math.max(1, cursor), p_limit: 500 });
    if (error) return { error: dbErrorMessage(error, "Couldn't check the rows.") };
    if (data === null) {
      const fin = await supabase.rpc("migration_finish_validation", { p_batch: batchId });
      if (fin.error) return { error: dbErrorMessage(fin.error, "Couldn't finish checking.") };
      revalidatePath(`/settings/migration/${batchId}`);
      return { ok: true, done: true };
    }
    return { ok: true, done: false, next: data as number };
  }
  if (kind === "import") {
    const { data, error } = await supabase.rpc("migration_import_chunk", { p_batch: batchId, p_limit: 200 });
    if (error) return { error: dbErrorMessage(error, "Couldn't import the rows.") };
    const r = data as { done: boolean; remaining?: number };
    if (r.done) {
      revalidatePath("/settings/migration");
      revalidatePath("/employees");
      revalidatePath("/participants");
    }
    return { ok: true, done: r.done, remaining: r.remaining };
  }
  const { data, error } = await supabase.rpc("migration_rollback_chunk", { p_batch: batchId, p_reason: reason ?? "", p_limit: 200 });
  if (error) return { error: dbErrorMessage(error, "Couldn't roll back.") };
  const r = data as { done: boolean; remaining?: number; paths?: string[] };
  // Document imports: the files of removed documents are deleted too (the
  // storage policy allows it only for rolled-back import files).
  if (r.paths?.length) await supabase.storage.from("employee-documents").remove(r.paths);
  if (r.done) {
    revalidatePath("/settings/migration");
    revalidatePath("/employees");
    revalidatePath("/participants");
    revalidatePath("/documents");
  }
  return { ok: true, done: r.done, remaining: r.remaining };
}

export async function setDecision(batchId: string, row: number, decision: "import" | "skip"): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success || !Number.isInteger(row) || !["import", "skip"].includes(decision)) return { error: "Row not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_set_decision", { p_batch: batchId, p_row: row, p_decision: decision });
  if (error) return { error: dbErrorMessage(error, "Couldn't change the row.") };
  revalidatePath(`/settings/migration/${batchId}`);
  return { ok: true };
}

export async function approveBatch(batchId: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success) return { error: "Import not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_approve", { p_batch: batchId });
  if (error) return { error: dbErrorMessage(error, "Couldn't approve the import.") };
  return { ok: true };
}

export async function cancelBatch(batchId: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success) return { error: "Import not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_cancel", { p_batch: batchId });
  if (error) return { error: dbErrorMessage(error, "Couldn't cancel the import.") };
  revalidatePath("/settings/migration");
  revalidatePath(`/settings/migration/${batchId}`);
  return { ok: true };
}

export async function saveTemplate(entity: string, name: string, mapping: Record<string, string>): Promise<ActionResult> {
  const session = await requirePermission("data.import");
  const v = z
    .object({ entity: z.enum(MIGRATION_ENTITIES), name: z.string().trim().min(2, "Name the template (2 to 80 characters)").max(80), mapping: z.record(z.string().max(60), z.string().max(200)) })
    .safeParse({ entity, name, mapping });
  if (!v.success) return { error: v.error.issues[0]?.message ?? "Couldn't save the template." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_save_template", {
    p_org: session.active.organisationId,
    p_entity: v.data.entity,
    p_name: v.data.name,
    p_mapping: v.data.mapping,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the template.") };
  return { ok: true, message: `Saved the template "${v.data.name}".` };
}

export async function deleteTemplate(templateId: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(templateId).success) return { error: "Template not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_delete_template", { p_template: templateId });
  if (error) return { error: dbErrorMessage(error, "Couldn't delete the template.") };
  revalidatePath("/settings/migration");
  return { ok: true };
}
