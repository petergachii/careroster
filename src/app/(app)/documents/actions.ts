"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession, requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, optionalDate, optionalText, type ActionResult } from "@/lib/actions";
import { sniffDocumentType } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";

const BUCKET = "employee-documents";

const recordSchema = z.object({
  employeeId: z.uuid(),
  categoryId: z.uuid("Choose a document category"),
  path: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|png|jpg|jpeg)$/),
  fileName: z.string().trim().min(1).max(200),
  issued_on: optionalDate,
  expires_on: optionalDate,
  reference_number: optionalText(100),
  notes: optionalText(1000),
  replaces: z.uuid().nullable().optional(),
  certificationId: z.uuid().nullable().optional(),
  qualificationId: z.uuid().nullable().optional(),
  submit: z.boolean(),
});
export type RecordDocumentInput = z.input<typeof recordSchema>;

function refresh(employeeId: string) {
  revalidatePath(`/employees/${employeeId}/documents`);
  revalidatePath("/profile/documents");
}

/** Read the first bytes of a stored file (as the signed-in user, so RLS applies). */
async function firstBytes(supabase: Awaited<ReturnType<typeof createClient>>, path: string): Promise<Uint8Array | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
  if (!data?.signedUrl) return null;
  try {
    const res = await fetch(data.signedUrl, { headers: { Range: "bytes=0-15" }, cache: "no-store" });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return value ?? null;
  } catch {
    return null;
  }
}

/**
 * Record a file the browser has just uploaded: create the draft, check the
 * file really is what it claims to be, then submit it if asked. On any failure
 * the draft and the file are removed, so nothing half-done is left behind.
 */
export async function recordDocument(input: RecordDocumentInput): Promise<ActionResult> {
  await requireOrgSession();
  const supabase = await createClient();
  const removeFile = () => supabase.storage.from(BUCKET).remove([String(input.path ?? "")]);

  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) {
    if (typeof input.path === "string") await removeFile();
    return { fieldErrors: fieldErrors(parsed.error), error: "Check the details and try again." };
  }
  const v = parsed.data;

  const { data: id, error } = await supabase.rpc("create_employee_document", {
    p_employee: v.employeeId,
    p_category: v.categoryId,
    p_path: v.path,
    p_file_name: v.fileName,
    p: { issued_on: v.issued_on, expires_on: v.expires_on, reference_number: v.reference_number, notes: v.notes },
    p_replaces: v.replaces ?? null,
    p_certification: v.certificationId ?? null,
    p_qualification: v.qualificationId ?? null,
  });
  if (error || !id) {
    await removeFile();
    return { error: dbErrorMessage(error, "Couldn't save the document.") };
  }

  const discard = async (message: string): Promise<ActionResult> => {
    await supabase.rpc("delete_document_draft", { p_document: id });
    await removeFile();
    return { error: message };
  };
  const { data: row } = await supabase.from("employee_documents").select("mime_type").eq("id", id).single();
  const bytes = await firstBytes(supabase, v.path);
  if (!bytes) return discard("Couldn't check the file. Try uploading it again.");
  if (!row || sniffDocumentType(bytes) !== row.mime_type) {
    return discard("This file isn't a real PDF, PNG or JPG. Save it in one of those formats and try again.");
  }

  if (v.submit) {
    const { data: status, error: submitError } = await supabase.rpc("submit_employee_document", { p_document: id });
    if (submitError) {
      refresh(v.employeeId);
      return { error: `${dbErrorMessage(submitError, "Couldn't submit the document.")} It has been saved as a draft.` };
    }
    refresh(v.employeeId);
    return { ok: true, message: status === "approved" ? "Document added and approved." : "Document submitted for review." };
  }
  refresh(v.employeeId);
  return { ok: true, message: "Saved as a draft. Submit it when you're ready." };
}

export async function submitDraft(documentId: string, employeeId: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(documentId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { data: status, error } = await supabase.rpc("submit_employee_document", { p_document: documentId });
  if (error) return { error: dbErrorMessage(error, "Couldn't submit the document.") };
  refresh(employeeId);
  return { ok: true, message: status === "approved" ? "Document approved." : "Document submitted for review." };
}

export async function updateDraft(documentId: string, employeeId: string, details: Record<string, string | null>): Promise<ActionResult> {
  await requireOrgSession();
  const parsed = z
    .object({ issued_on: optionalDate, expires_on: optionalDate, reference_number: optionalText(100), notes: optionalText(1000) })
    .safeParse(details);
  if (!z.uuid().safeParse(documentId).success || !parsed.success) return { error: "Check the details and try again." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_document_draft", { p_document: documentId, p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the details.") };
  refresh(employeeId);
  return { ok: true };
}

export async function deleteDraft(documentId: string, employeeId: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(documentId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { data: path, error } = await supabase.rpc("delete_document_draft", { p_document: documentId });
  if (error) return { error: dbErrorMessage(error, "Couldn't remove the draft.") };
  if (path) await supabase.storage.from(BUCKET).remove([path]);
  refresh(employeeId);
  return { ok: true };
}

const DECISIONS = ["start_review", "approve", "reject", "request_replacement"] as const;

export async function reviewDocument(
  documentId: string,
  employeeId: string,
  decision: (typeof DECISIONS)[number],
  reason?: string,
): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(documentId).success || !DECISIONS.includes(decision)) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_employee_document", {
    p_document: documentId,
    p_decision: decision,
    p_reason: reason?.trim().slice(0, 1000) || null,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the review.") };
  refresh(employeeId);
  return { ok: true };
}

// ------------------------------------------------------------------ categories

const categorySchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(2, "Enter a name").max(80),
  description: optionalText(500),
  expiry_rule: z.enum(["required", "optional", "none"]),
  requires_review: z.boolean(),
  employee_can_upload: z.boolean(),
  employee_can_view: z.boolean(),
  restricted: z.boolean(),
  required: z.boolean(),
  blocks_rostering: z.boolean(),
  reminder_days: z.coerce.number().int().min(0, "0–365 days").max(365, "0–365 days"),
  certification_kind: z.enum(["", "first_aid", "cpr", "manual_handling", "medication", "training", "other"]),
  active: z.boolean(),
});

export async function saveDocumentCategory(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("documents.configure");
  const on = (k: string) => formData.get(k) === "on";
  const parsed = categorySchema.safeParse({
    id: formData.get("id") || undefined,
    name: formData.get("name"),
    description: formData.get("description") ?? "",
    expiry_rule: formData.get("expiry_rule"),
    requires_review: on("requires_review"),
    employee_can_upload: on("employee_can_upload"),
    employee_can_view: on("employee_can_view"),
    restricted: on("restricted"),
    required: on("required"),
    blocks_rostering: on("blocks_rostering"),
    reminder_days: formData.get("reminder_days") || 30,
    certification_kind: formData.get("certification_kind") ?? "",
    active: formData.get("id") ? on("active") : true,
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_document_category", { p_org: session.active.organisationId, p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the category.") };
  revalidatePath("/settings/documents");
  return { ok: true, message: "Category saved." };
}
