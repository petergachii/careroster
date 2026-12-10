"use client";

import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { resetMemberPasskey } from "./actions";

export function ResetPasskey({ userId, name, hasTotp }: { userId: string; name: string; hasTotp: boolean }) {
  const [reason, setReason] = useState("");
  const [includeTotp, setIncludeTotp] = useState(false);
  const [result, setResult] = useState<{ error?: string; message?: string }>({});
  const [, start] = useTransition();
  return (
    <div className="grid justify-items-end gap-1">
      <ConfirmDialog
        title={`Reset ${name}'s passkey?`}
        description="Use this only when they've lost their device or can't use their passkey, and you've confirmed who they are (for example in person or by calling a number you already have). Never reset because of an email or message alone."
        confirmLabel="Reset passkey"
        destructive
        onConfirm={() =>
          new Promise<void>((resolve) =>
            start(async () => {
              setResult(await resetMemberPasskey({ userId, reason, includeTotp }));
              resolve();
            }),
          )
        }
        trigger={
          <Button variant="outline" size="sm">
            <KeyRound className="size-4" aria-hidden /> Reset
          </Button>
        }
      >
        <div className="grid gap-3 text-sm">
          <FormField id={`reason-${userId}`} label="Reason" hint="At least 10 characters. Recorded in the audit log.">
            <Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          {hasTotp && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={includeTotp} onChange={(e) => setIncludeTotp(e.target.checked)} />
              Also remove their authenticator app
            </label>
          )}
        </div>
      </ConfirmDialog>
      {result.error && (
        <p role="alert" className="text-xs text-destructive">
          {result.error}
        </p>
      )}
      {result.message && (
        <p role="status" className="text-xs text-muted-foreground">
          {result.message}
        </p>
      )}
    </div>
  );
}
