"use client";

import { useMemo, useState } from "react";
import { Upload, X } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/actions";
import { DOCUMENT_ACCEPT, checkDocumentFile, documentFileType, type DocumentCategory } from "@/lib/documents";
import { createClient } from "@/lib/supabase/client";
import { recordDocument } from "./actions";

export type Evidence = { id: string; name: string; kind: "certification" | "qualification" };

/**
 * Upload a document. The file goes straight from the browser to private
 * storage (the database decides who may write to this employee's folder);
 * the server then checks it and records it.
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
  const [state, setState] = useState<ActionResult>();
  const [pending, setPending] = useState(false);
  const category = useMemo(() => categories.find((c) => c.id === categoryId), [categories, categoryId]);

  async function send(form: HTMLFormElement, submit: boolean) {
    setState(undefined);
    if (!category) return setState({ error: "Choose a document category." });
    if (!file) return setState({ error: "Choose a file to upload." });
    const problem = checkDocumentFile(file);
    const type = documentFileType(file.name);
    if (problem || !type) return setState({ error: problem ?? "Choose a PDF, PNG or JPG file." });
    const fd = new FormData(form);
    const expires = String(fd.get("expires_on") ?? "");
    if (submit && category.expiry_rule === "required" && !expires) return setState({ error: "Enter the expiry date." });

    setPending(true);
    try {
      const path = `${organisationId}/${employeeId}/${crypto.randomUUID()}.${type.ext}`;
      const { error } = await createClient()
        .storage.from("employee-documents")
        .upload(path, file, { contentType: type.mime, upsert: false, cacheControl: "0" });
      if (error) return setState({ error: "The upload didn't finish. Check your connection and try again." });
      const link = String(fd.get("evidence") ?? "");
      const [kind, linkId] = link.split(":");
      const r = await recordDocument({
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
      });
      setState(r);
      if (r.ok) {
        toast.success(r.message ?? "Document saved");
        form.reset();
        setFile(null);
        onDone?.();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="grid gap-4 rounded-lg border bg-muted/30 p-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send(e.currentTarget, true);
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">{replaces ? `Replace ${replaces.name}` : "Upload a document"}</p>
        {onDone && (
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onDone}>
            <X />
          </Button>
        )}
      </div>
      <FormFeedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`doc-category-${replaces?.id ?? "new"}`} label="Document type" required>
          <NativeSelect value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={Boolean(replaces)}>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`doc-file-${replaces?.id ?? "new"}`} label="File" required hint="PDF, PNG or JPG, up to 10 MB.">
          <Input type="file" accept={DOCUMENT_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </FormField>
        {category?.description && <p className="text-sm text-muted-foreground sm:col-span-2">{category.description}</p>}
        <FormField id={`doc-issued-${replaces?.id ?? "new"}`} label="Issue date">
          <Input type="date" name="issued_on" />
        </FormField>
        {category?.expiry_rule !== "none" && (
          <FormField
            id={`doc-expires-${replaces?.id ?? "new"}`}
            label="Expiry date"
            required={category?.expiry_rule === "required"}
            hint={category?.expiry_rule === "optional" ? "Leave blank if it doesn't expire." : undefined}
          >
            <Input type="date" name="expires_on" />
          </FormField>
        )}
        <FormField id={`doc-ref-${replaces?.id ?? "new"}`} label="Reference or card number">
          <Input name="reference_number" maxLength={100} />
        </FormField>
        {evidence.length > 0 && (
          <FormField id={`doc-evidence-${replaces?.id ?? "new"}`} label="Evidence for" hint="Optional: link it to a recorded credential.">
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
        <FormField id={`doc-notes-${replaces?.id ?? "new"}`} label="Notes" className="sm:col-span-2">
          <Textarea name="notes" maxLength={1000} rows={2} />
        </FormField>
      </div>
      <div className="flex flex-wrap gap-2">
        <SubmitButton pending={pending}>
          <Upload /> {category && !category.requires_review ? "Upload" : "Upload and submit"}
        </SubmitButton>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={(e) => {
            const form = e.currentTarget.form;
            if (form) void send(form, false);
          }}
        >
          Save as draft
        </Button>
      </div>
    </form>
  );
}
