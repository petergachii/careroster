"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarX2, Phone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { reportCannotAttend } from "./actions";

/** "I can't attend" for a shift you're rostered on. A reason is required. */
export function CantAttendButton({ assignmentId, size = "default" }: { assignmentId: string; size?: "sm" | "default" }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState<{ number: string | null } | null>(null);

  if (phone) {
    return (
      <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        <p className="font-medium">Your coordinator has been told. This shift starts soon, so please phone them too.</p>
        {phone.number && (
          <a className="mt-2 inline-flex items-center gap-1 font-medium underline" href={`tel:${phone.number.replace(/\s/g, "")}`}>
            <Phone className="size-4" aria-hidden /> {phone.number}
          </a>
        )}
      </div>
    );
  }

  return (
    <ConfirmDialog
      trigger={
        <Button size={size} variant="outline">
          <CalendarX2 /> Can&apos;t attend
        </Button>
      }
      title="Can't attend this shift?"
      description="Your coordinator will be alerted straight away so they can find someone else. You'll come off this shift."
      confirmLabel="Tell my coordinator"
      destructive
      onConfirm={async () => {
        setError(null);
        const r = await reportCannotAttend(assignmentId, reason);
        if ("error" in r) {
          setError(r.error);
          toast.error(r.error);
          return;
        }
        if (r.phoneNow) setPhone({ number: r.phone });
        else {
          toast.success("Your coordinator has been told");
          router.push("/my-shifts");
        }
      }}
    >
      <div className="grid gap-1">
        <label htmlFor={`cant-${assignmentId}`} className="text-sm font-medium">
          Reason (required)
        </label>
        <Textarea
          id={`cant-${assignmentId}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          maxLength={500}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `cant-${assignmentId}-error` : undefined}
          placeholder="For example: unwell, car broke down"
        />
        {error && (
          <p id={`cant-${assignmentId}-error`} className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
