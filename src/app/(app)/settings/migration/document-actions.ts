"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";
import { documentFileType, sniffDocumentType } from "@/lib/documents";
import { firstBytes } from "@/lib/documents-server";
import { createClient } from "@/lib/supabase/server";

/*
 * Document archive import (1.2.3). The archive itself never comes here: the
 * browser sends the list of files, then uploads approved files straight to
 * private storage with the person's own session. These actions only call
 * the database functions (which check data.import and documents.upload) and
 * check each stored file's real type. File names and contents aren't logged.
 */

const BUCKET = "employee-documents";
const id = z.uuid();
const entrySchema = z.object({
  path: z.string().min(1).max(400),
  size: z.number().int().min(0).max(4_294_967_295),
  crc32: z.number().int().min(0).max(4_294_967_295),
  problem: z.string().max(40).nullable(),
  manifest: z
    .object({
      employee: z.string().max(200).optional(),
      category: z.string().max(200).optional(),
      issued_on: z.string().max(40).optional(),
      expires_on: z.string().max(40).optional(),
      reference_number: z.string().max(200).optional(),
    })
    .optional(),
});

export async function createDocumentBatch(input: { fileName: string; fingerprint: string; entries: z.input<typeof entrySchema>[] }): Promise<ActionResult & { id?: string }> {
  const session = await requirePermission("data.import");
  const v = z
    .object({ fileName: z.string().trim().min(1).max(255), fingerprint: z.string().max(200), entries: z.array(entrySchema).min(1).max(2000) })
    .safeParse(input);
  if (!v.success) return { error: "The archive's file list couldn't be read." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("migration_create_document_batch", {
    p_org: session.active.organisationId,
    p_file_name: v.data.fileName,
    p_fingerprint: v.data.fingerprint,
    p_entries: v.data.entries,
  });
  if (error || !data) return { error: dbErrorMessage(error, "Couldn't start the import.") };
  revalidatePath("/settings/migration");
  return { ok: true, id: data as string };
}

const rowSchema = z.object({
  employee_id: z.uuid().nullable().optional(),
  category_id: z.uuid().nullable().optional(),
  issued_on: z.string().max(40).optional(),
  expires_on: z.string().max(40).optional(),
  reference_number: z.string().max(100).optional(),
  decision: z.enum(["import", "skip"]).optional(),
  confirm: z.boolean().optional(),
});

export async function setDocumentRow(batchId: string, row: number, change: z.input<typeof rowSchema>): Promise<ActionResult> {
  await requirePermission("data.import");
  const v = rowSchema.safeParse(change);
  if (!id.safeParse(batchId).success || !Number.isInteger(row) || !v.success) return { error: "File not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_set_document_row", { p_batch: batchId, p_row: row, p: v.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't change the file.") };
  revalidatePath(`/settings/migration/${batchId}`);
  return { ok: true };
}

/** Apply the same change to several files (for example a category). Stops at the first refusal. */
export async function setDocumentRows(batchId: string, rows: number[], change: z.input<typeof rowSchema>): Promise<ActionResult & { changed?: number }> {
  await requirePermission("data.import");
  const v = rowSchema.safeParse(change);
  if (!id.safeParse(batchId).success || !v.success || rows.length > 500 || !rows.every(Number.isInteger)) return { error: "Files not found." };
  const supabase = await createClient();
  let changed = 0;
  for (const row of rows) {
    const { error } = await supabase.rpc("migration_set_document_row", { p_batch: batchId, p_row: row, p: v.data });
    if (error) {
      revalidatePath(`/settings/migration/${batchId}`);
      return { error: `Row ${row}: ${dbErrorMessage(error, "couldn't be changed.")}`, changed };
    }
    changed++;
  }
  revalidatePath(`/settings/migration/${batchId}`);
  return { ok: true, changed };
}

export type QueueItem = { row: number; path: string; size: number; employeeId: string; ext: string };

/** Approved files not yet uploaded, in order. */
export async function documentQueue(batchId: string): Promise<ActionResult & { items?: QueueItem[] }> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success) return { error: "Import not found." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("migration_rows")
    .select("row_number, raw, mapped")
    .eq("batch_id", batchId)
    .in("status", ["valid", "duplicate"])
    .eq("decision", "import")
    .order("row_number")
    .limit(2000);
  if (error) return { error: "Couldn't load the files to upload." };
  const items = (data ?? []).map((r) => ({
    row: r.row_number as number,
    path: (r.raw as { path: string }).path,
    size: Number((r.raw as { size: number }).size),
    employeeId: (r.mapped as { employee_id: string }).employee_id,
    ext: (r.mapped as { ext: string }).ext,
  }));
  return { ok: true, items };
}

/**
 * Record one uploaded file. The database checks the upload belongs to this
 * file and person; then the stored bytes are checked to be a real PDF, PNG
 * or JPG. If not, the record and the file are removed again.
 */
export async function importDocument(batchId: string, row: number, path: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success || !Number.isInteger(row) || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|png|jpg|jpeg)$/.test(path)) {
    return { error: "Upload not found." };
  }
  const supabase = await createClient();
  const [created, bytes] = await Promise.all([
    supabase.rpc("migration_import_document", { p_batch: batchId, p_row: row, p_path: path }),
    firstBytes(supabase, path),
  ]);
  if (created.error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return { error: dbErrorMessage(created.error, "Couldn't record the file.") };
  }
  const expected = documentFileType(path)?.mime;
  if (!bytes || !expected || sniffDocumentType(bytes) !== expected) {
    const reason = bytes ? "Not a real PDF, PNG or JPG (its content doesn't match its name)" : "Couldn't check the stored file";
    const { data: stored } = await supabase.rpc("migration_discard_document", { p_batch: batchId, p_row: row, p_reason: reason });
    await supabase.storage.from(BUCKET).remove([(stored as string | null) ?? path]);
    return { error: reason };
  }
  return { ok: true };
}

export async function failDocument(batchId: string, row: number, reason: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success || !Number.isInteger(row)) return { error: "File not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_fail_document", { p_batch: batchId, p_row: row, p_reason: reason.slice(0, 200) });
  if (error) return { error: dbErrorMessage(error, "Couldn't record the failure.") };
  return { ok: true };
}

export async function finishDocuments(batchId: string): Promise<ActionResult> {
  await requirePermission("data.import");
  if (!id.safeParse(batchId).success) return { error: "Import not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("migration_finish_documents", { p_batch: batchId });
  if (error) return { error: dbErrorMessage(error, "Couldn't finish the import.") };
  revalidatePath("/settings/migration");
  revalidatePath(`/settings/migration/${batchId}`);
  revalidatePath("/documents");
  return { ok: true };
}
