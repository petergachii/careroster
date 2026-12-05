"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { setOrganisationStatus } from "../../actions";

export function StatusControl({ organisationId, organisationName, status }: { organisationId: string; organisationName: string; status: "active" | "suspended" }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const suspending = status === "active";
  const ok = reason.trim().length >= 10;

  return (
    <div className="grid gap-3">
      <FormField
        id="status-reason"
        label={suspending ? "Reason for suspending" : "Reason for reactivating"}
        required
        hint="At least 10 characters. Recorded in the platform audit log and the organisation's own audit log."
        error={error}
      >
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />
      </FormField>
      <ConfirmDialog
        trigger={
          <Button variant={suspending ? "destructive" : "default"} disabled={!ok || pending} className="min-h-11 justify-self-start sm:min-h-9">
            {suspending ? "Suspend organisation" : "Reactivate organisation"}
          </Button>
        }
        title={suspending ? `Suspend ${organisationName}?` : `Reactivate ${organisationName}?`}
        description={
          suspending
            ? "Every member loses access to this organisation straight away. No data is deleted, and you can reactivate it at any time."
            : "Everyone who had access before the suspension gets it back."
        }
        confirmLabel={suspending ? "Suspend" : "Reactivate"}
        destructive={suspending}
        onConfirm={() =>
          new Promise<void>((resolve) =>
            start(async () => {
              const r = await setOrganisationStatus({ organisationId, status: suspending ? "suspended" : "active", reason });
              if (r.ok) {
                toast.success(r.message ?? "Done");
                setReason("");
                setError(undefined);
              } else setError(r.error);
              resolve();
            }),
          )
        }
      />
    </div>
  );
}
