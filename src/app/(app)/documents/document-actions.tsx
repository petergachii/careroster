"use client";

import { useState, useTransition } from "react";
import { Check, Download, Eye, RefreshCw, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import type { DocumentCategory } from "@/lib/documents";
import { DocumentPreview } from "@/components/document-preview/document-preview";
import { deleteDraft, documentAccessHistory, reviewDocument, submitDraft } from "./actions";
import { UploadDocumentForm, type Evidence } from "./upload-form";

type Doc = { id: string; file_name: string; status: string; employee_id: string; category_id: string };

function report(r: { error?: string; message?: string }, ok: string): void {
  if (r.error) toast.error(r.error);
  else toast.success(r.message ?? ok);
}

/** Preview (the default) and Download for one stored document; both go through the server's access checks. */
export function DocumentFileActions({ id, name }: { id: string; name: string }) {
  return (
    <>
      <DocumentPreview source={{ previewUrl: `/documents/${id}/preview`, downloadUrl: `/documents/${id}/file`, title: name }} />
      <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
        <a href={`/documents/${id}/file`} rel="noreferrer">
          <Download aria-hidden /> Download<span className="sr-only"> {name}</span>
        </a>
      </Button>
    </>
  );
}

/** Who opened this document and when (people with audit.view). Loaded when expanded. */
export function AccessHistory({ id }: { id: string }) {
  const [rows, setRows] = useState<{ action: string; created_at: string; actor_name: string }[] | null>(null);
  const [error, setError] = useState(false);
  return (
    <details
      className="text-muted-foreground"
      onToggle={(e) => {
        if (!(e.currentTarget as HTMLDetailsElement).open || rows) return;
        documentAccessHistory(id).then((r) => (r.ok && r.rows ? setRows(r.rows) : setError(true)));
      }}
    >
      <summary className="flex cursor-pointer items-center gap-1 text-xs">
        <Eye className="size-3" aria-hidden /> Who opened it
      </summary>
      <div className="mt-2 border-l pl-3 text-xs">
        {error ? (
          <p>Couldn&apos;t load the access history.</p>
        ) : rows === null ? (
          <p>Loading…</p>
        ) : rows.length === 0 ? (
          <p>Nobody has opened it since access was recorded (6 Dec 2026).</p>
        ) : (
          <ol className="grid gap-1">
            {rows.map((r, i) => (
              <li key={i}>
                {new Date(r.created_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })} · {r.action === "viewed" ? "Previewed" : "Downloaded"} by{" "}
                {r.actor_name}
              </li>
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

export function DraftActions({ doc }: { doc: Doc }) {
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" disabled={pending} onClick={() => start(async () => report(await submitDraft(doc.id, doc.employee_id), "Submitted"))}>
        <Send /> Submit
      </Button>
      <ConfirmDialog
        trigger={
          <Button size="sm" variant="ghost" disabled={pending}>
            <Trash2 /> Delete draft
          </Button>
        }
        title="Delete this draft?"
        description="The draft and its file are removed. Nothing was submitted."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => report(await deleteDraft(doc.id, doc.employee_id), "Draft deleted")}
      />
    </>
  );
}

function ReasonDialog({
  doc,
  decision,
  trigger,
  title,
  description,
  confirmLabel,
  required,
}: {
  doc: Doc;
  decision: "approve" | "reject" | "request_replacement";
  trigger: React.ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  required: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={trigger}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      destructive={decision === "reject"}
      onConfirm={async () => {
        if (required && reason.trim().length < 5) {
          toast.error("Give a reason (at least 5 characters).");
          return;
        }
        report(await reviewDocument(doc.id, doc.employee_id, decision, reason), "Saved");
      }}
    >
      <label className="grid gap-2 text-sm">
        <span className="font-medium">{required ? "Reason (the employee sees this)" : "Comment (optional)"}</span>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} />
      </label>
    </ConfirmDialog>
  );
}

export function ReviewActions({ doc, replacementWaiting }: { doc: Doc; replacementWaiting: boolean }) {
  const [pending, start] = useTransition();
  if (doc.status === "submitted" || doc.status === "under_review" || doc.status === "imported") {
    return (
      <>
        {doc.status === "submitted" && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => report(await reviewDocument(doc.id, doc.employee_id, "start_review"), "Marked as under review"))}>
            Start review
          </Button>
        )}
        <ReasonDialog
          doc={doc}
          decision="approve"
          required={false}
          trigger={
            <Button size="sm">
              <Check /> {doc.status === "imported" ? "Verify" : "Approve"}
            </Button>
          }
          title={doc.status === "imported" ? `Verify ${doc.file_name}?` : `Approve ${doc.file_name}?`}
          description={
            doc.status === "imported"
              ? "This document came from another system. Approve it only if it's the right person and category and the details, including the expiry date, match the document."
              : "Check the details match the document, including the expiry date."
          }
          confirmLabel={doc.status === "imported" ? "Verify and approve" : "Approve"}
        />
        <ReasonDialog
          doc={doc}
          decision="reject"
          required
          trigger={
            <Button size="sm" variant="outline">
              <X /> Reject
            </Button>
          }
          title={`Reject ${doc.file_name}?`}
          description="The employee is told why, so they can upload a new one."
          confirmLabel="Reject"
        />
      </>
    );
  }
  if ((doc.status === "approved" || doc.status === "rejected") && !replacementWaiting) {
    return (
      <ReasonDialog
        doc={doc}
        decision="request_replacement"
        required
        trigger={
          <Button size="sm" variant="ghost">
            <RefreshCw /> Ask for a new one
          </Button>
        }
        title="Ask for a replacement?"
        description="The employee is asked to upload a new version. This one stays on file until the new one is approved."
        confirmLabel="Send request"
      />
    );
  }
  return null;
}

export function ReplaceButton({
  doc,
  organisationId,
  category,
  evidence,
}: {
  doc: Doc;
  organisationId: string;
  category: DocumentCategory;
  evidence: Evidence[];
}) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <RefreshCw /> Upload new version
      </Button>
    );
  return (
    <div className="basis-full">
      <UploadDocumentForm
        organisationId={organisationId}
        employeeId={doc.employee_id}
        categories={[category]}
        evidence={evidence}
        replaces={{ id: doc.id, categoryId: category.id, name: doc.file_name }}
        onDone={() => setOpen(false)}
      />
    </div>
  );
}

export function UploadPanel(props: { organisationId: string; employeeId: string; categories: DocumentCategory[]; evidence: Evidence[] }) {
  const [open, setOpen] = useState(false);
  if (!props.categories.length) return null;
  return open ? (
    <UploadDocumentForm {...props} onDone={() => setOpen(false)} />
  ) : (
    <div>
      <Button onClick={() => setOpen(true)}>Upload a document</Button>
    </div>
  );
}
