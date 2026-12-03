"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { respondToShift } from "./actions";

/** Accept / decline. "assigned" shifts can be confirmed (accepted) or declined too. */
export function RespondButtons({ assignmentId, status, size = "default" }: { assignmentId: string; status: string; size?: "sm" | "default" }) {
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  if (!["offered", "assigned"].includes(status)) return null;

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size={size}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await respondToShift(assignmentId, true);
            if (r.error) toast.error(r.error);
            else toast.success(status === "offered" ? "Shift accepted" : "Shift confirmed");
          })
        }
      >
        <Check /> {status === "offered" ? "Accept" : "Confirm"}
      </Button>
      <ConfirmDialog
        trigger={
          <Button size={size} variant="outline" disabled={pending}>
            <X /> Decline
          </Button>
        }
        title="Decline this shift?"
        description="Your coordinator will be told. Adding a reason helps them find someone else."
        confirmLabel="Decline shift"
        destructive
        onConfirm={async () => {
          const r = await respondToShift(assignmentId, false, reason);
          if (r.error) toast.error(r.error);
          else toast.success("Shift declined");
        }}
      >
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} aria-label="Reason (optional)" placeholder="Reason (optional)" />
      </ConfirmDialog>
    </div>
  );
}
