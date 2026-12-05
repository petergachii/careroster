"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PLATFORM_ROLE_LABELS, type PlatformRole } from "@/lib/platform-roles";
import { grantPlatformRole, revokePlatformRole } from "../actions";

export function GrantRoleForm() {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        start(async () => {
          const r = await grantPlatformRole({ email: String(fd.get("email")), role: String(fd.get("role")), reason: String(fd.get("reason")) });
          if (r.ok) {
            toast.success(r.message ?? "Role granted");
            form.reset();
            setError(undefined);
          } else setError(r.error);
        });
      }}
    >
      <FormField id="grant-email" label="Email of an existing CareRoster account" required>
        <Input name="email" type="email" autoComplete="off" required />
      </FormField>
      <FormField id="grant-role" label="Role" required>
        <NativeSelect name="role" defaultValue="platform_readonly_admin">
          {(Object.keys(PLATFORM_ROLE_LABELS) as PlatformRole[]).map((r) => (
            <option key={r} value={r}>
              {PLATFORM_ROLE_LABELS[r]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField id="grant-reason" label="Reason" required hint="At least 10 characters; kept in the platform audit log." error={error}>
        <Textarea name="reason" rows={2} maxLength={500} required />
      </FormField>
      <Button type="submit" disabled={pending} className="min-h-11 justify-self-start sm:min-h-9">
        {pending ? "Granting…" : "Grant role"}
      </Button>
    </form>
  );
}

export function RevokeRole({ userId, email }: { userId: string; email: string }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm">
          Remove
        </Button>
      }
      title={`Remove ${email}'s platform role?`}
      description="They keep their CareRoster account and any organisation memberships."
      confirmLabel="Remove role"
      destructive
      onConfirm={async () => {
        const r = await revokePlatformRole({ userId, reason });
        if (r.ok) toast.success(r.message ?? "Removed");
        else {
          setError(r.error);
          toast.error(r.error ?? "Couldn't remove the role");
        }
      }}
    >
      <FormField id={`revoke-${userId}`} label="Reason" required hint="At least 10 characters." error={error}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
      </FormField>
    </ConfirmDialog>
  );
}
