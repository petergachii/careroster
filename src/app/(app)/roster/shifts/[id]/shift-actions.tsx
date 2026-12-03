"use client";

import { useState, useTransition } from "react";
import { Ban, Megaphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { cancelShift, deleteDraftShift, publishShift } from "../../actions";

export function ShiftActions({ shiftId, status, hasWorkers }: { shiftId: string; status: string; hasWorkers: boolean }) {
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  if (status === "cancelled" || status === "completed") return null;

  return (
    <>
      {status === "draft" && (
        <>
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await publishShift(shiftId);
                if (r.error) toast.error(r.error);
                else toast.success("Shift published");
              })
            }
          >
            <Megaphone /> Publish
          </Button>
          <ConfirmDialog
            trigger={
              <Button variant="outline">
                <Trash2 /> Delete
              </Button>
            }
            title="Delete this draft?"
            description="Drafts haven't been seen by workers, so they can be deleted permanently."
            confirmLabel="Delete draft"
            destructive
            onConfirm={async () => {
              const r = await deleteDraftShift(shiftId);
              if (r?.error) toast.error(r.error);
            }}
          />
        </>
      )}
      {status !== "draft" && (
        <ConfirmDialog
          trigger={
            <Button variant="outline">
              <Ban /> Cancel shift
            </Button>
          }
          title="Cancel this shift?"
          description={hasWorkers ? "Allocated workers will be notified. The shift stays on the roster as cancelled." : "The shift stays on the roster as cancelled."}
          confirmLabel="Cancel shift"
          destructive
          onConfirm={async () => {
            const r = await cancelShift(shiftId, reason);
            if (r.error) toast.error(r.error);
            else toast.success("Shift cancelled");
          }}
        >
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} aria-label="Reason for cancelling" placeholder="Reason (required), e.g. Participant unwell" />
        </ConfirmDialog>
      )}
    </>
  );
}
