"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession, requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, optionalDate, optionalText, type ActionResult } from "@/lib/actions";
import { DOCUMENT_MAX_BYTES, documentFileType, sniffDocumentType } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";
import { firstBytes } from "@/lib/documents-server";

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
  /** Measured in the browser; logged for monitoring only. */
  transferMs: z.number().int().min(0).max(3_600_000).optional(),
  bytes: z.number().int().min(0).max(DOCUMENT_MAX_BYTES).optional(),
});
export type RecordDocumentInput = z.input<typeof recordSchema>;
export type RecordDocumentResult = ActionResult & { status?: string };

function refresh(employeeId: string) {
  revalidatePath(`/employees/${employeeId}/documents`);
  revalidatePath("/profile/documents");
}

/** Times each step; logged once per upload with no identifiers or file names. */
function stepTimer() {
  const t0 = performance.now();
  const steps: Record<string, number> = {};
  return {
    async step<T>(name: string, p: Promise<T>): Promise<T> {
      const s = performance.now();
      try {
        return await p;
      } finally {
        steps[name] = Math.round(performance.now() - s);
      }
    },
    log(fields: Record<string, unknown>) {
      console.info(JSON.stringify({ event: "document_upload", server_ms: Math.round(performance.now() - t0), steps, ...fields }));
    },
  };
}

/**
 * Record a file the browser has just uploaded: create the draft and check the
 * file really is what it claims to be (both at once), then submit it if asked.
 * On failure the draft and the file are removed, so nothing half-done is left.
 * Calling it again with the same file is safe: it finishes the earlier save
 * instead of creating a second record.
 */
export async function recordDocument(input: RecordDocumentInput): Promise<RecordDocumentResult> {
  const timer = stepTimer();
  await timer.step("session", requireOrgSession());
  const supabase = await createClient();
  const removeFile = () => supabase.storage.from(BUCKET).remove([String(input.path ?? "")]);
  const metrics = { bytes: input.bytes ?? null, transfer_ms: input.transferMs ?? null, submit: Boolean(input.submit) };

  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) {
    if (typeof input.path === "string") await removeFile();
    timer.log({ ...metrics, outcome: "invalid", fields: parsed.error.issues.map((i) => i.path.join(".")) });
    return { fieldErrors: fieldErrors(parsed.error), error: "Check the details and try again." };
  }
  const v = parsed.data;
  const expected = documentFileType(v.path)?.mime;

  // The content check doesn't depend on the record, so both run together.
  const [created, bytes] = await Promise.all([
    timer.step(
      "create",
      Promise.resolve(
        supabase.rpc("create_employee_document", {
          p_employee: v.employeeId,
          p_category: v.categoryId,
          p_path: v.path,
          p_file_name: v.fileName,
          p: { issued_on: v.issued_on, expires_on: v.expires_on, reference_number: v.reference_number, notes: v.notes },
          p_replaces: v.replaces ?? null,
          p_certification: v.certificationId ?? null,
          p_qualification: v.qualificationId ?? null,
        }),
      ),
    ),
    timer.step("verify", firstBytes(supabase, v.path)),
  ]);

  let id = created.data as string | null;
  let status: string | null = "draft";
  if (created.error || !id) {
    // A retry after a lost response: the record already exists for this file.
    if (created.error?.code === "23505" && /already attached/i.test(created.error.message ?? "")) {
      const { data: existing } = await supabase.from("employee_documents").select("id, status").eq("storage_path", v.path).maybeSingle();
      if (existing) {
        id = existing.id as string;
        status = existing.status as string;
      }
    }
    if (!id) {
      await removeFile();
      timer.log({ ...metrics, outcome: "create_failed" });
      return { error: dbErrorMessage(created.error, "Couldn't save the document.") };
    }
  }

  const discard = async (message: string): Promise<RecordDocumentResult> => {
    await supabase.rpc("delete_document_draft", { p_document: id });
    await removeFile();
    return { error: message };
  };
  if (status === "draft") {
    if (!bytes) {
      timer.log({ ...metrics, outcome: "verify_failed" });
      return discard("Couldn't check the file. Try uploading it again.");
    }
    if (!expected || sniffDocumentType(bytes) !== expected) {
      timer.log({ ...metrics, outcome: "wrong_content" });
      return discard("This file isn't a real PDF, PNG or JPG. Save it in one of those formats and try again.");
    }
  }

  if (v.submit && status === "draft") {
    const { data: submitted, error: submitError } = await timer.step(
      "submit",
      Promise.resolve(supabase.rpc("submit_employee_document", { p_document: id })),
    );
    refresh(v.employeeId);
    if (submitError) {
      timer.log({ ...metrics, outcome: "submit_failed" });
      return { error: `${dbErrorMessage(submitError, "Couldn't submit the document.")} It has been saved as a draft.`, status: "draft" };
    }
    status = submitted as string;
  } else {
    refresh(v.employeeId);
  }
  timer.log({ ...metrics, outcome: "ok", status });
  const message =
    status === "approved"
      ? "Document added and approved."
      : status === "draft"
        ? "Saved as a draft. Submit it when you're ready."
        : "Uploaded and submitted for review. You'll be notified when it's reviewed.";
  return { ok: true, message, status: status ?? undefined };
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

/** Who opened a document (people with audit.view; the database checks both permission and access). */
export async function documentAccessHistory(documentId: string): Promise<ActionResult & { rows?: { action: string; created_at: string; actor_name: string }[] }> {
  await requirePermission("audit.view");
  if (!/^[0-9a-f-]{36}$/.test(documentId)) return { error: "Document not found." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("document_access_history", { p_document: documentId, p_limit: 20 });
  if (error) return { error: "Couldn't load the access history." };
  return { ok: true, rows: (data ?? []) as { action: string; created_at: string; actor_name: string }[] };
}
