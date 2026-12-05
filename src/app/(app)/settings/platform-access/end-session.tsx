"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { endSupportSessionAsOrganisation } from "./actions";

export function EndSupportSession({ sessionId }: { sessionId: string }) {
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button variant="destructive" className="min-h-11 justify-self-start sm:min-h-9">
          End this access now
        </Button>
      }
      title="End CareRoster support's access?"
      description="It stops immediately. Support would need to start a new session, and you'd be notified again."
      confirmLabel="End access"
      destructive
      onConfirm={async () => {
        const r = await endSupportSessionAsOrganisation({ sessionId, reason });
        if (r.ok) toast.success("Support access ended");
        else toast.error(r.error ?? "Couldn't end the session");
      }}
    >
      <FormField id={`end-${sessionId}`} label="Reason (optional)">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} />
      </FormField>
    </ConfirmDialog>
  );
}
