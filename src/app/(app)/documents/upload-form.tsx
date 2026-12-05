"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Loader2, RotateCcw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/actions";
import { DOCUMENT_ACCEPT, checkDocumentFile, documentFileType, formatBytes, sniffDocumentType, type DocumentCategory } from "@/lib/documents";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import { STAGE_LABELS, UploadError, readFileHead, uploadPercent, uploadToStorage, type UploadState } from "@/lib/upload";
import { cn } from "@/lib/utils";
import { recordDocument, type RecordDocumentInput } from "./actions";

export type Evidence = { id: string; name: string; kind: "certification" | "qualification" };

const BUCKET = "employee-documents";
const BUSY = new Set(["validating", "uploading", "saving"]);

async function browserSupabase() {
  // Loaded on demand so pages without an upload don't carry the library.
  const { createClient } = await import("@/lib/supabase/client");
  return createClient();
}

/**
 * Upload a document. The file goes straight from the browser to private
 * storage with real progress (the database decides who may write to this
 * employee's folder); the server then checks the content and records it.
 * If saving fails after the file arrived, "Retry" finishes the save without
 * sending the file again.
 */
export function UploadDocumentForm({
  organisationId,
  employeeId,
  categories,
  evidence,
  replaces,
  onDone,
}: {
  organisationId: string;
  employeeId: string;
  categories: DocumentCategory[];
  evidence: Evidence[];
  /** Replacing an existing document: category is fixed. */
  replaces?: { id: string; categoryId: string; name: string };
  onDone?: () => void;
}) {
  const [categoryId, setCategoryId] = useState(replaces?.categoryId ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState<ActionResult>();
  const [up, setUp] = useState<UploadState>({ stage: "ready" });
  const pending = useRef<{ input: RecordDocumentInput } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const saved = useRef(false);
  const category = useMemo(() => categories.find((c) => c.id === categoryId), [categories, categoryId]);
  const busy = BUSY.has(up.stage);
  const idSuffix = replaces?.id ?? "new";

  // A file that reached storage but was never saved is removed if the form goes away.
  useEffect(
    () => () => {
      const path = pending.current?.input.path;
      abort.current?.abort();
      if (path && !saved.current) void browserSupabase().then((s) => s.storage.from(BUCKET).remove([path]));
    },
    [],
  );

  async function save(input: RecordDocumentInput, retrying = false) {
    setUp((u) => ({ ...u, stage: "saving", error: undefined, message: retrying ? "Retrying" : undefined }));
    let r: Awaited<ReturnType<typeof recordDocument>>;
    try {
      r = await recordDocument(input);
    } catch {
      // The file is in storage; keep it so Retry only re-sends the details.
      setUp((u) => ({ ...u, stage: "failed", failedAt: "saving", error: "The file arrived, but saving the details didn't finish. Retry to complete it." }));
      return;
    }
    setFeedback(r);
    if (!r.ok) {
      // The server removed the file (or kept a draft and said so).
      pending.current = null;
      setUp((u) => ({ ...u, stage: "failed", failedAt: "saving", uploadedPath: undefined, error: r.error ?? "Couldn't save the document." }));
      return;
    }
    saved.current = true;
    pending.current = null;
    setUp((u) => ({ ...u, stage: "done", message: r.message }));
    toast.success(r.message ?? "Document saved");
    setFile(null);
    if (onDone) setTimeout(onDone, 1200);
  }

  async function send(form: HTMLFormElement, submit: boolean) {
    if (busy) return; // no double submissions
    // Read the fields first: they're disabled while busy, and disabled fields
    // are left out of FormData.
    const fd = new FormData(form);
    setFeedback(undefined);
    setUp({ stage: "validating" });
    const fail = (error: string) => setUp({ stage: "failed", failedAt: "validating", error });
    if (!category) return fail("Choose a document category.");
    if (!file) return fail("Choose a file to upload.");
    const type = documentFileType(file.name);
    const problem = checkDocumentFile(file);
    if (problem || !type) return fail(problem ?? "Choose a PDF, PNG or JPG file.");
    if (sniffDocumentType(await readFileHead(file)) !== type.mime) {
      return fail("This file isn't a real PDF, PNG or JPG. Save it in one of those formats and try again.");
    }
    const expires = String(fd.get("expires_on") ?? "");
    if (submit && category.expiry_rule === "required" && !expires) return fail("Enter the expiry date.");

    const supabase = await browserSupabase();
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return fail("Your session has expired. Sign in again, then retry.");

    const path = `${organisationId}/${employeeId}/${crypto.randomUUID()}.${type.ext}`;
    const link = String(fd.get("evidence") ?? "");
    const [kind, linkId] = link.split(":");
    const input: RecordDocumentInput = {
      employeeId,
      categoryId: category.id,
      path,
      fileName: file.name,
      issued_on: String(fd.get("issued_on") ?? ""),
      expires_on: category.expiry_rule === "none" ? "" : expires,
      reference_number: String(fd.get("reference_number") ?? ""),
      notes: String(fd.get("notes") ?? ""),
      replaces: replaces?.id ?? null,
      certificationId: kind === "certification" ? linkId : null,
      qualificationId: kind === "qualification" ? linkId : null,
      submit,
      bytes: file.size,
    };

    setUp({ stage: "uploading", sent: 0, total: file.size });
    abort.current = new AbortController();
    const t0 = performance.now();
    try {
      await uploadToStorage({
        supabaseUrl: SUPABASE_URL,
        apiKey: SUPABASE_PUBLISHABLE_KEY,
        accessToken: token,
        bucket: BUCKET,
        path,
        file,
        contentType: type.mime,
        signal: abort.current.signal,
        onProgress: (sent, total) => setUp((u) => (u.stage === "uploading" ? { ...u, sent, total } : u)),
      });
    } catch (e) {
      const error = e instanceof UploadError ? e.message : "The upload didn't finish. Check your connection and try again.";
      return setUp((u) => ({ ...u, stage: "failed", failedAt: "uploading", error }));
    } finally {
      abort.current = null;
    }
    input.transferMs = Math.round(performance.now() - t0);
    pending.current = { input };
    setUp((u) => ({ ...u, uploadedPath: path, transferMs: input.transferMs }));
    await save(input);
  }

  const percent = uploadPercent(up);
  const retryable = up.stage === "failed" && Boolean(up.uploadedPath);

  return (
    <form
      className="grid gap-4 rounded-lg border bg-muted/30 p-4"
      noValidate
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void send(e.currentTarget, true);
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">{replaces ? `Replace ${replaces.name}` : "Upload a document"}</p>
        {onDone && (
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onDone} disabled={busy}>
            <X />
          </Button>
        )}
      </div>
      <FormFeedback state={feedback?.fieldErrors ? feedback : undefined} />
      <fieldset disabled={busy || up.stage === "done"} className="grid gap-3 sm:grid-cols-2">
        <FormField id={`doc-category-${idSuffix}`} label="Document type" required>
          <NativeSelect value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={Boolean(replaces)}>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`doc-file-${idSuffix}`} label="File" required hint="PDF, PNG or JPG, up to 10 MB. A clear photo of a card is fine.">
          <Input
            type="file"
            accept={DOCUMENT_ACCEPT}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              if (up.stage === "failed" || up.stage === "done") setUp({ stage: "ready" });
            }}
          />
        </FormField>
        {file && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground sm:col-span-2">
            <FileText className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{file.name}</span>
            <span className="shrink-0">· {formatBytes(file.size)}</span>
          </p>
        )}
        {category?.description && <p className="text-sm text-muted-foreground sm:col-span-2">{category.description}</p>}
        <FormField id={`doc-issued-${idSuffix}`} label="Issue date">
          <Input type="date" name="issued_on" />
        </FormField>
        {category?.expiry_rule !== "none" && (
          <FormField
            id={`doc-expires-${idSuffix}`}
            label="Expiry date"
            required={category?.expiry_rule === "required"}
            hint={category?.expiry_rule === "optional" ? "Leave blank if it doesn't expire." : undefined}
          >
            <Input type="date" name="expires_on" />
          </FormField>
        )}
        <FormField id={`doc-ref-${idSuffix}`} label="Reference or card number">
          <Input name="reference_number" maxLength={100} />
        </FormField>
        {evidence.length > 0 && (
          <FormField id={`doc-evidence-${idSuffix}`} label="Evidence for" hint="Optional: link it to a recorded credential.">
            <NativeSelect name="evidence" defaultValue="">
              <option value="">Nothing</option>
              {evidence.map((e) => (
                <option key={e.id} value={`${e.kind}:${e.id}`}>
                  {e.name} ({e.kind})
                </option>
              ))}
            </NativeSelect>
          </FormField>
        )}
        <FormField id={`doc-notes-${idSuffix}`} label="Notes" className="sm:col-span-2">
          <Textarea name="notes" maxLength={1000} rows={2} />
        </FormField>
      </fieldset>

      <UploadProgress state={up} percent={percent} fileName={file?.name} />

      <div className="flex flex-wrap gap-2">
        {up.stage === "uploading" ? (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => abort.current?.abort()}>
            <X /> Cancel upload
          </Button>
        ) : retryable ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => pending.current && void save(pending.current.input, true)}>
            <RotateCcw /> Retry saving
          </Button>
        ) : up.stage === "done" ? (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setUp({ stage: "ready" })}>
            <Upload /> Upload another
          </Button>
        ) : (
          <>
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
              {category && !category.requires_review ? "Upload" : "Upload and submit"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              disabled={busy}
              onClick={(e) => {
                const form = e.currentTarget.form;
                if (form) void send(form, false);
              }}
            >
              Save as draft
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

const STEPS = [
  { key: "validating", label: "Check" },
  { key: "uploading", label: "Upload" },
  { key: "saving", label: "Save" },
  { key: "done", label: "Done" },
] as const;

/** Stages, a real progress bar while bytes move, and a live announcement for screen readers. */
function UploadProgress({ state, percent, fileName }: { state: UploadState; percent: number | null; fileName?: string }) {
  if (state.stage === "ready") return null;
  const failedIndex = state.stage === "failed" ? STEPS.findIndex((s) => s.key === state.failedAt) : -1;
  const current = state.stage === "failed" ? failedIndex : STEPS.findIndex((s) => s.key === state.stage);
  const reached = (i: number) => current > i || state.stage === "done";
  const sentText =
    state.stage === "uploading" && state.total
      ? `${formatBytes(state.sent ?? 0)} of ${formatBytes(state.total)}${percent !== null ? ` · ${percent}%` : ""}`
      : null;
  const announcement =
    state.stage === "failed"
      ? `Upload didn't finish. ${state.error ?? ""}`
      : state.stage === "done"
        ? state.message ?? "Document saved."
        : state.stage === "saving" && state.message === "Retrying"
          ? "Retrying the save."
          : `${STAGE_LABELS[state.stage]}${fileName ? `: ${fileName}` : ""}.`;

  return (
    <div
      className={cn(
        "grid gap-2 rounded-md border bg-background p-3 text-sm",
        state.stage === "failed" && "border-destructive/40",
        state.stage === "done" && "border-success/40 motion-safe:animate-[confirm-pulse_700ms_ease-out]",
      )}
    >
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Upload progress">
        {STEPS.map((s, i) => (
          <li
            key={s.key}
            className={cn("flex items-center gap-1.5", current === i ? "font-medium text-foreground" : reached(i) ? "text-foreground" : "text-muted-foreground")}
            aria-current={current === i ? "step" : undefined}
          >
            <span
              className={cn(
                "grid size-5 place-items-center rounded-full border text-[11px]",
                reached(i) && "border-primary bg-primary text-primary-foreground",
                current === i && state.stage !== "done" && state.stage !== "failed" && "border-primary",
                failedIndex === i && "border-destructive bg-destructive text-white",
              )}
              aria-hidden
            >
              {reached(i) ? (
                <Check className="size-3" />
              ) : failedIndex === i ? (
                <X className="size-3" />
              ) : current === i ? (
                <Loader2 className="size-3 motion-safe:animate-spin" />
              ) : (
                i + 1
              )}
            </span>
            {s.label}
          </li>
        ))}
      </ol>
      {state.stage === "uploading" && (
        <div className="grid gap-1">
          <progress className="upload-progress h-2 w-full" max={100} value={percent ?? undefined} aria-label="Upload progress" />
          {sentText && <span className="text-xs text-muted-foreground tabular-nums">{sentText}</span>}
        </div>
      )}
      {state.stage === "saving" && (
        <p className="text-muted-foreground">
          {state.uploadedPath ? "File uploaded. " : ""}
          {state.message === "Retrying" ? "Retrying the save…" : "Checking the file and saving the details…"}
        </p>
      )}
      {state.stage === "done" && <p className="font-medium text-success">{state.message}</p>}
      {state.stage === "failed" && <p className="text-destructive">{state.error}</p>}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
