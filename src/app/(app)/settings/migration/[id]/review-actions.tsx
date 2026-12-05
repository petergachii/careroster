"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { approveBatch, cancelBatch, setDecision } from "../actions";
import { StepRunner } from "./step-runner";

export function DecisionToggle({ batchId, row, decision, label }: { batchId: string; row: number; decision: "import" | "skip"; label: string }) {
  const [value, setValue] = useState(decision);
  const [pending, start] = useTransition();
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
      <input
        type="checkbox"
        checked={value === "import"}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked ? "import" : "skip";
          setValue(next);
          start(async () => {
            const r = await setDecision(batchId, row, next);
            if (!r.ok) {
              setValue(next === "import" ? "skip" : "import");
              toast.error(r.error ?? "Couldn't change the row");
            }
          });
        }}
      />
      Import as a new {label}
    </label>
  );
}

export function ApproveImport({ batchId, count, total, label, documents = false }: { batchId: string; count: number; total: number; label: string; documents?: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  if (running && !documents) return <StepRunner batchId={batchId} kind="import" total={total} label="Importing" />;
  return (
    <ConfirmDialog
      trigger={<Button className="min-h-11 sm:min-h-9">Approve and import {count.toLocaleString("en-AU")} {label}</Button>}
      title={`Import ${count.toLocaleString("en-AU")} ${label}?`}
      description={
        documents
          ? "Next, the approved files are uploaded from your computer, checked, and added as Imported – verification required. The import can be rolled back until they're verified."
          : "Each record is created with a link to this import, so it can be rolled back later. Rows with errors and skipped duplicates aren't imported."
      }
      confirmLabel="Approve and import"
      onConfirm={async () => {
        const r = await approveBatch(batchId);
        if (!r.ok) return void toast.error(r.error ?? "Couldn't approve the import");
        // Documents are uploaded by the page's uploader; spreadsheets import here.
        if (documents) router.refresh();
        else setRunning(true);
      }}
    />
  );
}

export function RollbackImport({ batchId, total, label }: { batchId: string; total: number; label: string }) {
  const [reason, setReason] = useState("");
  const [running, setRunning] = useState(false);
  if (running) return <StepRunner batchId={batchId} kind="rollback" total={total} label="Rolling back" reason={reason} />;
  return (
    <ConfirmDialog
      trigger={
        <Button variant="destructive" className="min-h-11 justify-self-start sm:min-h-9">
          Roll back this import
        </Button>
      }
      title="Roll back this import?"
      description={`${label} from this import are removed only if nobody has changed or used them since. Anything else is kept and listed, so later work is never undone.`}
      confirmLabel="Roll back"
      destructive
      onConfirm={() => {
        if (reason.trim().length < 10) {
          toast.error("Give a reason (at least 10 characters)");
          return;
        }
        setRunning(true);
      }}
    >
      <FormField id="rollback-reason" label="Reason" required hint="At least 10 characters. Recorded in the audit log.">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} />
      </FormField>
    </ConfirmDialog>
  );
}

export function CancelImport({ batchId }: { batchId: string }) {
  const router = useRouter();
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" className="min-h-11 sm:min-h-9">
          Cancel import
        </Button>
      }
      title="Cancel this import?"
      description="Nothing has been created. The uploaded rows are deleted straight away."
      confirmLabel="Cancel import"
      destructive
      onConfirm={async () => {
        const r = await cancelBatch(batchId);
        if (r.ok) {
          toast.success("Import cancelled");
          router.refresh();
        } else toast.error(r.error ?? "Couldn't cancel the import");
      }}
    />
  );
}
